// Every color and size in web.module.css, against the design language's own file. No Pi Roam starts.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

const css = await readFile(join(dirname(dirname(fileURLToPath(import.meta.url))), "web.module.css"), "utf8");
const tokens = JSON.parse(await readFile(process.env.TOKENS!, "utf8"));

/** `--rbf-text-main` is `text.main`, `--rbf-size-list-row` is `size.listRow`. */
function tokenOf(name: string) {
	const [group, ...rest] = name.replace(/^--rbf-/, "").split("-");
	return tokens[group!]?.[rest.map((part, i) => (i === 0 ? part : part[0]!.toUpperCase() + part.slice(1))).join("")];
}

/** Measured in his picture: the file has no name for them, so nothing checks their values. */
const DRAWN = ["--rbf-ring", "--rbf-hairline", "--rbf-edge", "--rbf-in", "--rbf-level", "--rbf-pitch", "--rbf-font", "--rbf-font-ask"];

const layers = (shadow: readonly { readonly color: string; readonly offsetX: string; readonly offsetY: string; readonly blur: string }[]) => shadow;
const px = (text: string) => text.replace(/^0px$/, "0");

it("18 look: every value has the design language's name and is its value", () => {
	const variables = [...css.matchAll(/^\t(--rbf-[\w-]+):\s*([^;]+);/gm)].map(([, name, value]) => [name!, value!.trim()] as const);
	assert.ok(variables.length > 40, "the values are at the top of the file");
	for (const [name, value] of variables) {
		if (DRAWN.includes(name)) continue;
		const token = tokenOf(name);
		assert.ok(token, `${name} is in the design language's file`);
		if (token.light !== undefined) {
			const [light, dark] = [token.light.$value, token.dark.$value];
			const want = typeof light === "string" ? `light-dark(${light}, ${dark})` : layers(light).map(({ color, offsetY, blur }, i) => `0 ${px(offsetY)} ${px(blur)} light-dark(${color}, ${dark[i].color})`).join(", ");
			assert.equal(value, want, name);
		} else if (typeof token.$value === "object") {
			const { fontSize, lineHeight, fontWeight, fontFamily } = token.$value;
			assert.equal(value, `${fontWeight} ${fontSize} / ${lineHeight} var(--rbf-font${fontFamily === "{font.ask}" ? "-ask" : ""})`, name);
		} else assert.equal(value, String(token.$value), name);
	}
});

it("18 look: no color stands in the rules by hand", () => {
	const rules = css.slice(css.indexOf("}") + 1).replace(/--circle-fill: light-dark\([^)]*\)/g, "");
	assert.deepEqual(rules.match(/#[0-9a-f]{3,8}\b|rgba?\(/gi) ?? [], []);
	assert.ok(!/\burl\(/.test(css), "Roam's build takes a url() for a file, and the whole plugin doesn't load");
});
