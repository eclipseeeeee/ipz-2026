// Top-view floor plan of a project's rooms; x/z are room centres, in metres.
const SVG_NS = 'http://www.w3.org/2000/svg';

function svgNode(tag, attributes) {
  const node = document.createElementNS(SVG_NS, tag);
  Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, value));
  return node;
}

export function planThumbnail(rooms) {
  const rects = rooms.map((r) => ({
    x: r.x - r.width / 2, y: r.z - r.length / 2, width: r.width, height: r.length,
  }));
  if (!rects.length) rects.push({ x: 0, y: 0, width: 4, height: 3 });

  const minX = Math.min(...rects.map((r) => r.x));
  const minY = Math.min(...rects.map((r) => r.y));
  const width = Math.max(...rects.map((r) => r.x + r.width)) - minX;
  const height = Math.max(...rects.map((r) => r.y + r.height)) - minY;
  const pad = Math.max(width, height) * 0.08;

  const svg = svgNode('svg', {
    class: 'plan-thumb',
    viewBox: `${minX - pad} ${minY - pad} ${width + 2 * pad} ${height + 2 * pad}`,
    'aria-hidden': 'true',
  });
  svg.append(...rects.map((r) => svgNode('rect', r)));
  return svg;
}
