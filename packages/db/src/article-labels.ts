const numeric = (tag: string, key: string) =>
  Number(tag.match(new RegExp(" " + key + '="(-?[0-9.]+)(?:px)?"'))?.[1]);

const padding = 14;
const canvasWidth = 1200;
export function labelWidth(text: string, size: number) {
  let units = 0;
  for (const ch of text) {
    if (/[ilI.,:!'| ]/.test(ch)) units += 0.32;
    else if (/[a-z0-9]/.test(ch) && !/[mw]/.test(ch)) units += 0.59;
    else if (/[A-Z]/.test(ch) && !/[MW]/.test(ch)) units += 0.73;
    else units += 1;
  }
  return Math.ceil(size * units);
}

function labelBounds(tag: string, value: string) {
  const x = numeric(tag, "x"),
    y = numeric(tag, "y"),
    size = numeric(tag, "font-size");
  return {
    x,
    y,
    size,
    width: labelWidth(value.replace(/&(amp|gt|lt|quot);/g, "x"), size),
    centered: tag.includes('text-anchor="middle"'),
    end: tag.includes('text-anchor="end"') !== tag.includes('direction="rtl"'),
  };
}

type Box = { x: number; y: number; width: number; height: number };

function overlaps(a: Box, b: Box) {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

function contains(outer: Box, inner: Box) {
  return (
    outer.x <= inner.x &&
    outer.y <= inner.y &&
    outer.x + outer.width >= inner.x + inner.width &&
    outer.y + outer.height >= inner.y + inner.height
  );
}

function readable(drawing: string, nodes: Box[], height: number) {
  const canvas = { x: 0, y: 0, width: canvasWidth, height };
  const labels: Box[] = [];
  for (const [tag, text] of drawing.matchAll(
    /<text\b[^>]*>([^<>]+)<\/text>/g,
  )) {
    const { x, y, size, width, centered, end } = labelBounds(tag, text!);
    const length = numeric(tag, "textLength") || width;
    if (size <= 0 || length < width * 0.5) return false;
    const middle = /dominant-baseline="(?:central|middle)"/.test(tag);
    const bounds = {
      x: x - (centered ? length / 2 : end ? length : 0),
      y: y - size * (middle ? 0.5 : 0.8),
      width: length,
      height: size,
    };
    if (
      !contains(canvas, bounds) ||
      labels.some((l) => overlaps(l, bounds)) ||
      nodes.some((n) => overlaps(n, bounds) && !contains(n, bounds))
    )
      return false;
    labels.push(bounds);
  }
  return labels.length > 0;
}

function widenNodes(markup: string, base: string) {
  const labels = [...markup.matchAll(/<text\b[^>]*>([^<>]+)<\/text>/g)]
    .map(([tag, text]) => labelBounds(tag, text!))
    .filter((l) => l.centered && Number.isFinite(l.width));
  const nodes = [...markup.matchAll(/<circle\b[^>]*\/>/g)].map(([tag]) => ({
    x: numeric(tag, "cx"),
    y: numeric(tag, "cy"),
    r: numeric(tag, "r"),
  }));
  return markup.replace(/<circle\b[^>]*\/>/g, (tag: string) => {
    const x = numeric(tag, "cx"),
      y = numeric(tag, "cy"),
      r = numeric(tag, "r");
    const inside = labels.filter((l) => l.x === x && Math.abs(l.y - y) < r);
    if (!inside.length) return tag;
    const wanted = Math.max(
      ...inside.map((l) => l.width / 2 + padding),
      inside.length > 1 ? r + padding : r,
    );
    const free =
      Math.min(
        x,
        canvasWidth - x,
        ...nodes
          .filter((n) => n.x !== x && Math.abs(n.y - y) < n.r + r)
          .map((n) => Math.abs(n.x - x) / 2),
      ) - padding;
    const radius = Math.ceil(Math.min(wanted, free));
    if (!(radius > r)) return tag;
    const attrs = tag
      .slice(7, -2)
      .replace(/ (?:cx|cy|r|rx|ry|x|y|width|height)="[^"]*"/g, "")
      .replace('fill="none"', 'fill="' + base + '"');
    return `<rect x="${x - radius}" y="${y - r}" width="${2 * radius}" height="${2 * r}" rx="${Math.round(r / 3)}"${attrs}/>`;
  });
}

function diamondBounds(markup: string) {
  return [...markup.matchAll(/<polygon\b[^>]* points="([0-9.,\s]+)"/g)].flatMap(
    ([, points]) => {
      const values = points!
        .trim()
        .split(/[\s,]+/)
        .map(Number);
      if (values.length !== 8 || !values.every(Number.isFinite)) return [];
      const xs = values.filter((_, i) => i % 2 === 0),
        ys = values.filter((_, i) => i % 2 === 1);
      const x = Math.min(...xs),
        y = Math.min(...ys);
      const width = Math.max(...xs) - x,
        height = Math.max(...ys) - y;
      const centerX = x + width / 2,
        centerY = y + height / 2;
      if (
        width <= 0 ||
        height <= 0 ||
        xs.some((px, i) => (px === centerX) === (ys[i] === centerY))
      )
        return [];
      return [{ x, y, width, height }];
    },
  );
}
function fitWidth(text: string, width: number, available: number) {
  const limit = Math.floor(available);
  if (limit <= 0 || width <= limit) return text;
  return text.replace(
    "<text ",
    `<text textLength="${limit}" lengthAdjust="spacingAndGlyphs" `,
  );
}
export function fitLabels(markup: string, base: string, height: number) {
  if (/ (?:transform|dx|dy)=|<tspan\b/.test(markup)) return;
  const plainLabels = /<text\b[^>]*>[^<>]+<\/text>/g;
  const positioned = markup.replace(/<text\b[^>]*>/g, (tag) => {
    const size = numeric(tag, "font-size") || 30;
    const attrs = [
      tag.includes(" font-size=") ? "" : ` font-size="${size}"`,
      tag.includes(" x=") ? "" : ` x="${padding}"`,
      tag.includes(" y=") ? "" : ` y="${size + padding}"`,
    ];
    return tag.replace(">", attrs.join("") + ">");
  });
  let drawing = widenNodes(positioned, base);
  if (!drawing.includes("<g")) {
    const labels = drawing.match(plainLabels) ?? [];
    drawing = drawing.replace(plainLabels, "") + labels.join("");
  }
  const boxes = [...drawing.matchAll(/<rect\b[^>]*>/g)]
    .map(([tag]) => ({
      x: numeric(tag, "x") || 0,
      y: numeric(tag, "y") || 0,
      width: numeric(tag, "width"),
      height: numeric(tag, "height"),
    }))
    .filter((b) => b.width !== canvasWidth || b.height !== height);
  const diamonds = diamondBounds(drawing);
  const nodes = [...boxes, ...diamonds];
  const canvas = { x: 0, y: 0, width: canvasWidth, height };
  for (const [i, node] of nodes.entries()) {
    if (node.width <= 0 || node.height <= 0 || !contains(canvas, node)) return;
    if (
      nodes
        .slice(0, i)
        .some(
          (other) =>
            overlaps(node, other) &&
            !contains(node, other) &&
            !contains(other, node),
        )
    )
      return;
  }
  const positions = (drawing.match(plainLabels) ?? []).map((tag) => ({
    x: numeric(tag, "x"),
    y: numeric(tag, "y"),
  }));
  const connector = drawing.search(/<(?:line|polyline|path)\b/);
  if (connector >= 0)
    drawing = drawing.replace(
      /<rect\b[^>]*>/g,
      (tag: string, index: number) => {
        if (index < connector || !tag.includes('fill="none"')) return tag;
        const x = numeric(tag, "x");
        const y = numeric(tag, "y");
        const w = numeric(tag, "width");
        const h = numeric(tag, "height");
        if (!(w < canvasWidth && h < height)) return tag;
        return positions.some(
          (p) => p.x === x + w / 2 && p.y > y && p.y < y + h,
        )
          ? tag.replace('fill="none"', 'fill="' + base + '"')
          : tag;
      },
    );
  const singleLabelDiamonds = diamonds.filter(
    (box) =>
      positions.filter(
        (p) =>
          p.x === box.x + box.width / 2 &&
          p.y > box.y &&
          p.y < box.y + box.height,
      ).length === 1,
  );
  const fittedDrawing = drawing.replace(
    /<text\b[^>]*>([^<>]+)<\/text>/g,
    (all: string, value: string) => {
      const { x, y, width, size, centered, end } = labelBounds(all, value);
      if (![x, y, width, size].every(Number.isFinite)) return all;
      const diamond = singleLabelDiamonds.find(
        (b) => x === b.x + b.width / 2 && y > b.y && y < b.y + b.height,
      );
      if (centered && diamond && size * 2 < diamond.height) {
        const baseline = diamond.y + diamond.height / 2 + size * 0.35;
        return fitWidth(
          all.replace(/ y="[^"]*"/, ` y="${baseline}"`),
          width,
          diamond.width * (1 - size / diamond.height) - padding,
        );
      }
      const row = nodes.filter((b) => y > b.y && y < b.y + b.height);
      const enclosed = row.filter((b) => x > b.x && x < b.x + b.width);
      if (enclosed.length) {
        const limit = Math.min(
          ...enclosed.map((b) => {
            const left = x - b.x - padding;
            const right = b.x + b.width - x - padding;
            return centered ? 2 * Math.min(left, right) : end ? left : right;
          }),
        );
        return fitWidth(all, width, limit);
      }
      const left =
        Math.max(
          0,
          ...row.map((b) => b.x + b.width).filter((edge) => edge <= x),
        ) + padding;
      const right =
        Math.min(
          canvasWidth,
          ...row.map((b) => b.x).filter((edge) => edge >= x),
        ) - padding;
      const space = right - left;
      const fitted = space >= width * 0.45 ? Math.min(space, width) : width;
      const offset = centered ? fitted / 2 : end ? fitted : 0;
      const start = Math.max(left, Math.min(x - offset, right - fitted));
      const position = space >= fitted ? start + offset : x;
      const bottom = Math.max(
        ...boxes
          .filter(
            (b) =>
              b.y + b.height <= y &&
              position - offset < b.x + b.width &&
              position - offset + width > b.x,
          )
          .map((b) => b.y + b.height),
      );
      const baseline = Math.max(
        y,
        Math.min(height - padding, bottom + size + padding / 2),
      );
      return fitWidth(all, width, fitted)
        .replace(/ x="[^"]*"/, ' x="' + position + '"')
        .replace(/ y="[^"]*"/, ' y="' + baseline + '"')
        .replace(/ stroke-(?:width|linejoin)="[^"]*"/g, "")
        .replace(
          'stroke="none"',
          `stroke="${base}" paint-order="stroke" stroke-linejoin="round" stroke-width="${Math.ceil(size / 4)}"`,
        );
    },
  );
  if (readable(fittedDrawing, nodes, height)) return fittedDrawing;
}
