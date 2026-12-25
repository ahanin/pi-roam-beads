// A git repository's address as people write it, for git and for bd. bd takes much more (a bare word is a DoltHub database,
// a password in the address is stored as written), so only git's own forms pass, and never one with a secret in it.

/** An address: as git takes it, as bd takes it, and as the pane shows it. */
export type Address = { readonly git: string; readonly bd: string; readonly shown: string };

/** The address people wrote, or why it is none: no form git has, or a secret in it. */
export function addressOf(written: string): Address | "invalid" | "secret" {
	const text = written.trim().replace(/^git\+/, "");
	if (/[\s\p{Cc}]/u.test(text)) return "invalid";
	// `git@host:group/project.git`, ssh's short form.
	if (/^[\w.-]+@[\w.-]+:(?!\/\/)[^:]+$/.test(text)) return { git: text, bd: text, shown: text };
	if (/^\/[^/]/.test(text)) return { git: text, bd: `git+file://${text}`, shown: text };
	if (!/^(https?|ssh|file):\/\//.test(text) || !URL.canParse(text)) return "invalid";
	const { protocol, username, password, hostname, pathname } = new URL(text);
	// An access token stands in for the name in an https address.
	if (password !== "" || (username !== "" && protocol !== "ssh:")) return "secret";
	if ((hostname === "" && protocol !== "file:") || pathname.length < 2) return "invalid";
	return { git: text, bd: `git+${text}`, shown: shownOf(text) };
}

/** A remote's address as bd lists it, for people: without bd's prefix and any secret. */
export function shownOf(url: string): string {
	return url
		.replace(/^git\+/, "")
		.replace(/^file:\/\//, "")
		.replace(/^(https?:\/\/)[^/@]*@/, "$1")
		.replace(/^(ssh:\/\/[^/:@]+):[^/@]*@/, "$1@")
		.replace("/./", "/");
}

/** A remote bd lists, as git takes it; none for one that is no git repository. */
export function gitUrlOf(url: string): string | undefined {
	return url.startsWith("git+") ? url.slice("git+".length) : undefined;
}

/** A short name for ids from a folder's name: `My Shop.app` gives `my-shop-app`. */
export function idNameOf(folder: string): string {
	const name = (folder.split(/[/\\]/).filter(Boolean).at(-1) ?? "")
		.normalize("NFKD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^[^a-z]+|-+$/g, "")
		.slice(0, 20)
		.replace(/-+$/, "");
	return name === "" ? "work" : name;
}
