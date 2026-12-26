// A list of any length: only the rows near what shows are in the page, and room is kept for the rest. Always there as
// well are the first and the last row, and the one last used with its neighbours: so the focus and what is typed in a row
// outlast scrolling, and Tab, the pane's keys and the way back find the next row in the page.
import {
	type ComponentProps,
	Fragment,
	type ReactElement,
	type SyntheticEvent,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { flushSync } from "react-dom";

/** A list this short is in the page whole. */
const WHOLE = 40;
/** How far past what shows rows are kept, in pixels; and in how many at a time they come and go. */
const BEYOND = 200;
const STEP = 8;
/** A row's height before one was measured. */
const GUESS = 32;

type Place = { readonly "aria-posinset": number; readonly "aria-setsize": number };

type Props<T> = Omit<ComponentProps<"ul">, "children"> & {
	readonly items: readonly T[];
	readonly keyOf: (item: T) => string;
	/** One item's row, a single `li`, which takes `place`: with rows left out, a list can't tell where one stands. */
	readonly row: (item: T, place: Place) => ReactElement;
};

/** The heights of a list's rows: measured, or as those measured first are on average. */
class Heights {
	#known = new Map<string, number>();
	#mean: number | undefined;
	#width = 0;

	of(key: string): number {
		return this.#known.get(key) ?? this.#mean ?? GUESS;
	}

	/** Takes the heights of what `box` holds: a key for each row, none for the room between. */
	measure(box: HTMLElement, held: readonly (string | undefined)[]) {
		const { width, bottom } = box.getBoundingClientRect();
		if (width !== this.#width) {
			this.#known.clear();
			this.#mean = undefined;
			this.#width = width;
		}
		// From one's top to the next one's, so the margins between count.
		const tops = Array.from(box.children, (each) => each.getBoundingClientRect().top);
		held.forEach((key, at) => {
			const top = tops[at];
			if (key !== undefined && top !== undefined) this.#known.set(key, (tops[at + 1] ?? bottom) - top);
		});
		if (this.#known.size > 0)
			this.#mean ??= [...this.#known.values()].reduce((sum, each) => sum + each, 0) / this.#known.size;
	}
}

export function LongList<T>({ items, keyOf, row, ...list }: Props<T>) {
	const box = useRef<HTMLUListElement>(null);
	const [heights] = useState(() => new Heights());
	const [{ from, to }, setSpan] = useState({ from: 0, to: 24 });
	const [used, setUsed] = useState<string>();
	const whole = items.length <= WHOLE;

	const wanted = new Set<number>();
	if (!whole) {
		const at = used === undefined ? -1 : items.findIndex((item) => keyOf(item) === used);
		const near = at === -1 ? [] : [at - 1, at, at + 1];
		for (const each of [0, ...near, items.length - 1]) if (items[each] !== undefined) wanted.add(each);
		for (let each = from; each < Math.min(to, items.length); each++) wanted.add(each);
	}
	const rows: ReactElement[] = [];
	const held: (string | undefined)[] = [];
	let next = 0;
	for (const at of whole ? items.keys() : [...wanted].sort((a, b) => a - b)) {
		const item = items[at] as T;
		if (at > next) {
			let room = 0;
			for (const left of items.slice(next, at)) room += heights.of(keyOf(left));
			rows.push(<li aria-hidden key={`room ${rows.length}`} role="presentation" style={{ blockSize: room }} />);
			held.push(undefined);
		}
		rows.push(
			<Fragment key={`row ${keyOf(item)}`}>
				{row(item, { "aria-posinset": at + 1, "aria-setsize": items.length })}
			</Fragment>,
		);
		held.push(keyOf(item));
		next = at + 1;
	}

	/** Measures the rows in the page and finds which should be. */
	const place = useCallback(
		(now: { readonly items: readonly T[]; readonly held: typeof held; readonly keyOf: (item: T) => string }) => {
			const scroller = box.current?.closest("[data-beads-scroll]");
			// Out of sight nothing has a height: what was there stays for the way back.
			if (now.items.length <= WHOLE || box.current === null || !scroller || scroller.clientHeight === 0) return;
			heights.measure(box.current, now.held);
			const view = scroller.getBoundingClientRect();
			let bottom = box.current.getBoundingClientRect().top;
			let first = 0;
			let end = 0;
			for (const [at, item] of now.items.entries()) {
				if (bottom > view.bottom + BEYOND) break;
				bottom += heights.of(now.keyOf(item));
				if (bottom < view.top - BEYOND) first = at + 1;
				end = at + 1;
			}
			const span = { from: Math.floor(first / STEP) * STEP, to: Math.ceil(end / STEP) * STEP };
			setSpan((had) => (had.from === span.from && had.to === span.to ? had : span));
		},
		[heights],
	);
	const latest = useRef({ items, held, keyOf });
	useLayoutEffect(() => {
		latest.current = { items, held, keyOf };
		place(latest.current);
	});
	useEffect(() => {
		const scroller = box.current?.closest("[data-beads-scroll]");
		if (whole || box.current === null || !scroller) return;
		// In the frame that scrolls, so no empty room shows.
		const follow = () => flushSync(() => place(latest.current));
		const observer = new ResizeObserver(() => place(latest.current));
		observer.observe(scroller);
		observer.observe(box.current);
		scroller.addEventListener("scroll", follow, { passive: true });
		return () => {
			observer.disconnect();
			scroller.removeEventListener("scroll", follow);
		};
	}, [whole, place]);

	const use = ({ target }: SyntheticEvent) => {
		const at = Array.from(box.current?.children ?? []).findIndex((each) => each.contains(target as Node));
		if (held[at] !== undefined) setUsed(held[at]);
	};
	return (
		<ul {...list} onFocus={use} onPointerDown={use} ref={box}>
			{rows}
		</ul>
	);
}
