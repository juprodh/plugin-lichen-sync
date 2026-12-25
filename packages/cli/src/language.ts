import {
	languageEndonym,
	languageOptions,
} from "@lichen-wiki/client/languages";
import { closest } from "./closest.ts";

const englishNames = new Intl.DisplayNames(["en"], {
	type: "language",
	fallback: "none",
});

/** The code of a language typed as "French", "français", "fr" or "pt-BR", or null when there is none. */
export function languageCode(typed: string): string | null {
	const wanted = typed.trim().toLowerCase();
	const named = known().find((code) =>
		[languageName(code), languageEndonym(code)].some(
			(name) => name.toLowerCase() === wanted,
		),
	);
	if (named) return named;
	// A tag's shape alone proves nothing: "frnch" has a valid one.
	const tag = wanted.replace("_", "-");
	try {
		return englishNames.of(tag)
			? (Intl.getCanonicalLocales(tag)[0] ?? null)
			: null;
	} catch {
		return null;
	}
}

/** The English name nearest to a mistyped one, or null when none is near. */
export function closestLanguage(typed: string): string | null {
	return closest(typed.trim(), known().map(languageName));
}

function known(): string[] {
	const { common, all } = languageOptions("en");
	return [...common, ...all].map(({ code }) => code);
}

export function languageName(code: string): string {
	return englishNames.of(code) ?? code;
}

export function systemLanguage(): string {
	const { locale } = Intl.DateTimeFormat().resolvedOptions();
	return new Intl.Locale(locale).language;
}
