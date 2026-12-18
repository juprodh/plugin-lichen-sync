const MINUTE = 60_000;
const UNITS = [
	["year", 365 * 24 * 60 * MINUTE],
	["month", 30 * 24 * 60 * MINUTE],
	["week", 7 * 24 * 60 * MINUTE],
	["day", 24 * 60 * MINUTE],
	["hour", 60 * MINUTE],
	["minute", MINUTE],
] as const;

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** As "3 hours ago" or "yesterday". */
export function timeAgo(iso: string, now = Date.now()): string {
	const elapsed = now - Date.parse(iso);
	for (const [unit, length] of UNITS) {
		if (elapsed >= length) {
			return relative.format(-Math.floor(elapsed / length), unit);
		}
	}
	return "just now";
}
