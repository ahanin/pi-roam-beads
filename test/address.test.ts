// Addresses people may write, and what git's failures mean.
import assert from "node:assert/strict";
import { it } from "node:test";
import { addressOf, gitUrlOf, idNameOf, shownOf } from "../address.ts";
import { whySilent } from "../git.ts";
import { parseDiff } from "../parse.ts";
import { replacedBy } from "../sharing.ts";

it("takes git's forms of an address and gives bd its own", () => {
	const bd = (written: string) => {
		const address = addressOf(written);
		return typeof address === "string" ? address : address.bd;
	};
	assert.equal(bd(" https://host.test/a/b.git "), "git+https://host.test/a/b.git");
	assert.equal(bd("https://host.test/a/b"), "git+https://host.test/a/b");
	assert.equal(bd("git@host.test:a/b.git"), "git@host.test:a/b.git");
	assert.equal(bd("ssh://git@host.test/a/b.git"), "git+ssh://git@host.test/a/b.git");
	assert.equal(bd("/srv/git/b.git"), "git+file:///srv/git/b.git");
	for (const written of [
		"junk",
		"-x",
		"--upload-pack=x",
		"https://",
		"https://host.test",
		"ext::sh -c x",
		"a b",
		"//x/y",
	])
		assert.equal(bd(written), "invalid", written);
});

it("takes no secret in an address, and shows none bd has", () => {
	for (const written of ["https://me:pass@host.test/a.git", "https://token@host.test/a.git", "ssh://me:p@host.test/a"])
		assert.equal(addressOf(written), "secret", written);
	assert.equal(shownOf("git+https://me:pass@host.test/a.git"), "https://host.test/a.git");
	assert.equal(shownOf("git+ssh://git@host.test/./a/b.git"), "ssh://git@host.test/a/b.git");
	assert.equal(shownOf("git+file:///srv/b.git"), "/srv/b.git");
	assert.equal(gitUrlOf("https://doltremoteapi.dolthub.com/x"), undefined);
});

it("makes a short name for ids from any folder", () => {
	assert.deepEqual(["/a/My Shop.app", "/a/2024-plans", "/a/Café", "/a/магазин", "C:\\work\\Shop"].map(idNameOf), [
		"my-shop-app",
		"plans",
		"cafe",
		"work",
		"shop",
	]);
});

it("tells why a repository didn't answer", () => {
	assert.equal(whySilent("fatal: unable to access: Could not resolve host: x"), "offline");
	assert.equal(whySilent("git@x: Permission denied (publickey)."), "noAccess");
	assert.equal(whySilent("could not read Username for 'https://x': terminal prompts disabled"), "noAccess");
	assert.equal(whySilent("fatal: repository 'https://x/' not found"), "notFound");
	assert.equal(whySilent("odd"), "other");
});

it("finds the changes a later one replaced, field by field", () => {
	const diff = (from: object, to: object) =>
		parseDiff(JSON.stringify([{ IssueID: "a", DiffType: "modified", OldValue: from, NewValue: to }]));
	const base = { title: "T", status: "open", priority: 2 };
	const mine = diff(base, { ...base, title: "Mine", priority: 0 });
	const came = diff(
		{ ...base, title: "Mine", priority: 0 },
		{ ...base, title: "Theirs", priority: 0, status: "closed" },
	);
	assert.deepEqual(replacedBy(mine, came), [
		{ id: "a", title: "Theirs", field: "title", mine: "Mine", now: "Theirs" },
	]);
	assert.deepEqual(replacedBy(mine, []), []);
	assert.deepEqual(parseDiff("No changes between a and b\n"), []);
});
