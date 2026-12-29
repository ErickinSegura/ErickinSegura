// Draws the profile from profile.json and what GitHub knows about each repository.
// Run it with: GITHUB_TOKEN=$(gh auth token) node scripts/build.mjs
import fs from "node:fs";

const ROOT = new URL("../", import.meta.url);
const read = (file) => fs.readFileSync(new URL(file, ROOT), "utf8");
const { user, links, repos } = JSON.parse(read("profile.json"));
const { font, widths } = JSON.parse(read("scripts/handjet.json"));

const WIDTH = 640;
const CELL = 2;
const RED = "#f0443e";
const WHITE = "#f2f2f2";
const TEXT = "#b5b5b5";
const DIM = "#8f8f8f";
// Where the line's stars sit, by turns, and where the line crosses from one picture to the next.
const RAIL = [34, 82];
const CROSSING = 58;
const LEFT = 126;
const BAYER = [
    [0, 48, 12, 60, 3, 51, 15, 63], [32, 16, 44, 28, 35, 19, 47, 31], [8, 56, 4, 52, 11, 59, 7, 55], [40, 24, 36, 20, 43, 27, 39, 23],
    [2, 50, 14, 62, 1, 49, 13, 61], [34, 18, 46, 30, 33, 17, 45, 29], [10, 58, 6, 54, 9, 57, 5, 53], [42, 26, 38, 22, 41, 25, 37, 21],
];
const threshold = (column, row) => (BAYER[((row % 8) + 8) % 8][((column % 8) + 8) % 8] + 0.5) / 64;

// ---- What GitHub knows

async function ask(query) {
    const response = await fetch("https://api.github.com/graphql", {
        method: "POST",
        headers: { authorization: `bearer ${process.env.GITHUB_TOKEN}`, "user-agent": user },
        body: JSON.stringify({ query }),
    });
    const { data, errors, message } = await response.json();
    if (!data || errors) throw new Error(errors?.map((error) => error.message).join("\n") ?? message);
    return data;
}

const { user: profile, ...found } = await ask(`{
    user(login: "${user}") {
        repositories(privacy: PUBLIC, ownerAffiliations: OWNER) { totalCount }
        contributionsCollection { contributionCalendar { totalContributions weeks { contributionDays { date weekday contributionCount } } } }
    }
    ${repos.map(({ repo }, index) => `r${index}: repository(owner: "${user}", name: "${repo}") {
        url description stargazerCount isPrivate
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) { totalSize edges { size node { name } } }
        defaultBranchRef { target { ... on Commit { committedDate history { totalCount } } } }
    }`).join("\n")}
}`);

// The one with the latest commit goes first.
const cards = repos.map((entry, index) => {
    const { languages, defaultBranchRef, ...data } = found[`r${index}`];
    if (data.isPrivate) throw new Error(`${entry.repo} is private`);
    const { committedDate, history } = defaultBranchRef.target;
    return {
        ...data,
        id: entry.repo.toLowerCase(),
        name: entry.name ?? entry.repo,
        text: entry.text ?? data.description ?? "",
        website: entry.website,
        date: committedDate,
        commits: history.totalCount,
        languages: languages.edges.map(({ size, node }) => ({ name: node.name, share: size / languages.totalSize })).filter(({ share }) => share >= 0.05).slice(0, 3),
    };
}).sort((a, b) => b.date.localeCompare(a.date));

// ---- Drawing

const escape = (text) => String(text).replace(/[&<>"]/g, (letter) => `&#${letter.charCodeAt(0)};`);
const widthOf = (text, size, weight = 500) => [...text].reduce((sum, letter) => sum + (widths[weight][letter] ?? 50), 0) * size / 100;

function wrap(text, size, room) {
    const lines = [""];
    for (const word of text.split(/\s+/)) {
        const longer = `${lines.at(-1)} ${word}`.trim();
        if (widthOf(longer, size) <= room) lines[lines.length - 1] = longer;
        else lines.push(word);
    }
    return lines;
}

const write = (text, x, y, size, colour, weight = 500) => `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${colour}">${escape(text)}</text>`;
const box = (x, y, width, height) => `M${x} ${y}h${width}v${height}h${-width}z`;
const path = (d, colour, extra = "") => `<path d="${d}" fill="${colour}"${extra}/>`;
const cross = (x, y, arm = 8) => box(x - arm, y - 1, arm * 2 + 2, 2) + box(x, y - 1 - arm, 2, arm * 2 + 2) + box(x - 2, y - 3, 6, 6);

// The same dice for the same picture, so only what changes on GitHub changes a file.
function dice(name) {
    let seed = [...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 2147483647, 7);
    return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

function glow(x, y, reach, strength = 1) {
    let d = "";
    for (let row = -reach; row <= reach; row += 1) {
        for (let column = -reach; column <= reach; column += 1) {
            const light = (1 - Math.hypot(column, row) / reach) * strength;
            if (light > 0 && light ** 1.6 > threshold(column, row)) d += box(x + column * CELL, y - 1 + row * CELL, CELL, CELL);
        }
    }
    return d;
}

// A straight line of cells; `every` leaves gaps between them.
function line(x1, y1, x2, y2, every = 1) {
    const steps = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)) / CELL;
    let d = "";
    for (let step = 0; step <= steps; step += every) {
        const at = (from, to) => Math.round((from + (to - from) * step / (steps || 1)) / CELL) * CELL;
        d += box(at(x1, x2), at(y1, y2), CELL, CELL);
    }
    return d;
}

const DUST = path(BAYER.flatMap((cells, row) => cells.map((value, column) => (value < 16 ? box(column * CELL, row * CELL, CELL, CELL) : ""))).join(""), "#0f0f0f");

function save(name, width, height, content, { clear = [] } = {}) {
    const roll = dice(name);
    const stars = ["", "", ""];
    for (let index = 0; index < width * height / 2600; index += 1) {
        const x = Math.floor(roll() * width / CELL) * CELL;
        const y = Math.floor(roll() * height / CELL) * CELL;
        const kind = Math.floor(roll() * 3);
        if (!clear.some(([left, top, right, bottom]) => x > left && x < right && y > top && y < bottom)) stars[kind] += box(x, y, CELL, CELL);
    }
    fs.writeFileSync(new URL(`assets/${name}.svg`, ROOT), `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<style>@font-face{font-family:Handjet;font-weight:100 900;src:url(data:font/woff2;base64,${font})}text{font-family:Handjet,monospace}
.twinkle{animation:twinkle 4s steps(4) infinite alternate}.beat{animation:beat 2.4s steps(8) infinite}
@keyframes twinkle{to{opacity:.2}}@keyframes beat{50%{opacity:.35}}@media(prefers-reduced-motion:reduce){.twinkle,.beat{animation:none}}</style>
<defs><pattern id="dust" width="16" height="16" patternUnits="userSpaceOnUse">${DUST}</pattern></defs>
<rect width="${width}" height="${height}" fill="#010101"/><rect width="${width}" height="${height}" fill="url(#dust)"/>
${path(stars[0], "#4a4a4a")}${path(stars[1], "#7c7c7c")}${path(stars[2], "#b0b0b0", ' class="twinkle"')}
${content}
</svg>
`);
}

// A button like the portfolio's: four stars joined by a dotted outline.
function button(label, x, y) {
    const width = Math.round(widthOf(label, 20, 700) / 2) * 2 + 40;
    const [right, bottom] = [x + width, y + 38];
    const outline = line(x, y, right, y, 3) + line(x, bottom, right, bottom, 3) + line(x, y, x, bottom, 3) + line(right, y, right, bottom, 3);
    const corners = [[x, y], [right, y], [x, bottom], [right, bottom]].map(([left, top]) => cross(left, top + 1, 6)).join("");
    return { width, drawing: path(outline, DIM) + path(corners, WHITE) + write(label, x + 21, y + 26, 20, WHITE, 700) };
}

// Says that a title is a link: an arrow leaving towards the top right.
const arrow = (x, y) => box(x + 4, y, 14, 4) + box(x + 14, y + 4, 4, 10)
    + Array.from({ length: 7 }, (_, step) => box(x + step * CELL, y + 14 - step * CELL, 4, 4)).join("");

function drawLink({ name }, width) {
    const { width: across } = button(name, 0, 0);
    save(`link-${name.toLowerCase()}`, width, 72, button(name, Math.round((width - across) / 4) * 2, 16).drawing, { clear: [[10, 8, width - 10, 64]] });
}

// A year of contributions as a sky: the busier the day, the bigger its star. The red line joins
// the busiest day of each month.
function drawSky({ totalContributions, weeks }) {
    const STEP = 11;
    const days = weeks.flatMap(({ contributionDays }, week) => contributionDays.map(({ date, weekday, contributionCount }) => ({
        date, count: contributionCount, x: Math.round((22 + week * STEP) / CELL) * CELL, y: 82 + weekday * 14,
    })));
    const most = Math.max(1, ...days.map(({ count }) => count));
    const best = Object.values(Object.groupBy(days.filter(({ count }) => count), ({ date }) => date.slice(0, 7)))
        .map((month) => month.reduce((a, b) => (b.count > a.count ? b : a)));
    const trail = best.slice(1).map((day, index) => line(best[index].x, best[index].y, day.x, day.y)).join("");
    const shapes = { none: "", few: "", some: "", many: "" };
    for (const { count, x, y } of days) {
        if (!count) shapes.none += box(x, y, CELL, CELL);
        else if (count / most < 0.2) shapes.few += box(x - 2, y, 6, 2) + box(x, y - 2, 2, 6);
        else if (count / most < 0.5) shapes.some += cross(x, y + 1, 4);
        else shapes.many += cross(x, y + 1, 6);
    }
    const top = best.map(({ x, y }) => cross(x, y + 1, 6)).join("");
    const last = best.at(-1);
    const content = write(totalContributions.toLocaleString("en"), 22, 46, 40, WHITE, 700)
        + write("contributions in the last year", 30 + widthOf(totalContributions.toLocaleString("en"), 40, 700), 46, 24, TEXT)
        + path(shapes.none, "#333") + path(trail, RED) + path(shapes.few, DIM) + path(shapes.some, "#cfcfcf") + path(shapes.many, WHITE) + path(top, RED)
        + (last ? path(glow(last.x, last.y + 1, 14), RED, ' class="beat"') + path(box(last.x - 2, last.y - 2, 6, 6), "#fff0ea") : "");
    save("sky", WIDTH, 192, content, { clear: [[0, 0, WIDTH, 192]] });
}

function drawTitle(count) {
    const content = write("Repositories", 70, 60, 46, WHITE, 700) + path(box(70, 74, 56, 4), RED)
        + write(`${cards.length} of ${count}`, 84 + widthOf("Repositories", 46, 700), 60, 24, DIM)
        + path(line(RAIL[0], 50, CROSSING, 108), RED) + path(glow(RAIL[0], 50, 10), RED) + path(cross(RAIL[0], 50), RED);
    save("title", WIDTH, 108, content, { clear: [[60, 20, 420, 84]] });
}

const month = (date) => new Date(date).toLocaleDateString("en", { month: "short", year: "numeric", timeZone: "UTC" });

function drawCard({ id, name, text, languages, commits, stargazerCount, date, website }, index) {
    const room = WIDTH - LEFT - 24;
    const lines = wrap(text, 24, room);
    const star = { x: RAIL[(index + 1) % 2], y: 36 };
    const bar = 60 + lines.length * 29 + 8;
    const height = Math.ceil((bar + 66 + (website ? 4 : 28)) / 4) * 4;
    const last = index === cards.length - 1;

    // How much of each language there is, from solid to dust.
    const total = Math.floor(room / CELL);
    const shades = [[WHITE, 1], [RED, 0.72], [DIM, 0.4]];
    let from = 0;
    let labelAt = LEFT;
    const sum = languages.reduce((all, { share }) => all + share, 0);
    const bars = languages.map(({ name: language, share }, place) => {
        const [colour, density] = shades[place];
        const until = place === languages.length - 1 ? total : from + Math.round(total * share / sum);
        let d = "";
        for (let row = 0; row < 4; row += 1) for (let column = from; column < until - 1; column += 1) if (density > threshold(column, row)) d += box(LEFT + column * CELL, bar + row * CELL, CELL, CELL);
        from = until;
        const label = `${language} ${Math.round(share * 100)}%`;
        const drawing = path(d, colour) + path(box(labelAt, bar + 21, 8, 8), colour) + write(label, labelAt + 14, bar + 31, 20, TEXT);
        labelAt += widthOf(label, 20) + 36;
        return drawing;
    }).join("");

    const facts = [`${commits.toLocaleString("en")} commits`, `Last one in ${month(date)}`, stargazerCount && `${stargazerCount} ${stargazerCount === 1 ? "star" : "stars"}`].filter(Boolean);
    let factAt = LEFT;
    const details = facts.map((fact) => {
        const drawing = write(fact, factAt, bar + 57, 20, DIM);
        factAt += widthOf(fact, 20) + 24;
        return drawing;
    }).join("");

    const trail = line(CROSSING, 0, star.x, star.y) + (last && !website ? "" : line(star.x, star.y, CROSSING, height));
    const content = path(trail, RED)
        // The latest one beats.
        + path(glow(star.x, star.y, 15), RED, index ? "" : ' class="beat"') + path(cross(star.x, star.y), RED) + path(box(star.x - 2, star.y - 3, 6, 6), "#fff0ea")
        + write(name, LEFT, 46, 38, WHITE, 700) + path(arrow(LEFT + Math.round(widthOf(name, 38, 700) / CELL) * CELL + 12, 26), RED)
        + lines.map((words, row) => write(words, LEFT, 78 + row * 29, 24, TEXT)).join("") + bars + details;
    save(`repo-${id}`, WIDTH, height, content, { clear: [[LEFT - 8, 0, WIDTH, height]] });
    if (website) save(`site-${id}`, WIDTH, 84, path(last ? "" : line(CROSSING, 0, CROSSING, 84), RED) + button("Website", LEFT, 10).drawing, { clear: [[LEFT - 8, 0, 260, 60]] });
}

// ---- Everything to its file

for (const file of fs.readdirSync(new URL("assets/", ROOT))) if (file.endsWith(".svg")) fs.rmSync(new URL(`assets/${file}`, ROOT));
const calendar = profile.contributionsCollection.contributionCalendar;
links.forEach((link) => drawLink(link, WIDTH / links.length));
drawSky(calendar);
drawTitle(profile.repositories.totalCount);
cards.forEach(drawCard);

// Pictures touch each other, so there can be no spaces between them.
const picture = (file, alt, url, width = "100%") => `<a href="${url}"><img src="assets/${file}" alt="${escape(alt)}" width="${width}" align="top"></a>`;
const github = `https://github.com/${user}`;
const drawn = [
    picture("header.gif", "Erick Segura Sánchez, next to a black hole", links[0].url),
    ...links.map(({ name, url }) => picture(`link-${name.toLowerCase()}.svg`, name, url, `${100 / links.length}%`)),
    picture("sky.svg", `${calendar.totalContributions} contributions in the last year`, github),
    picture("title.svg", "Repositories", `${github}?tab=repositories`),
    ...cards.flatMap(({ id, name, text, url, website, commits, date, languages }) => [
        picture(`repo-${id}.svg`, `${name}: ${text} ${languages.map((language) => language.name).join(", ")}. ${commits} commits, the last one in ${month(date)}.`, url),
        ...(website ? [picture(`site-${id}.svg`, `${name}'s website`, website)] : []),
    ]),
].join("");

const [START, END] = ["<!-- drawn:start -->", "<!-- drawn:end -->"];
const readme = read("README.md");
const [from, until] = [readme.indexOf(START), readme.indexOf(END)];
if (from < 0 || until < from) throw new Error(`README.md needs ${START} and ${END}`);
fs.writeFileSync(new URL("README.md", ROOT), `${readme.slice(0, from + START.length)}\n<p>${drawn}</p>\n${readme.slice(until)}`);
console.log(`${cards.length} repositories, ${calendar.totalContributions} contributions`);
