export function xmlBlocks(xml, tag) {
  const re = new RegExp(`<${tag}(\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "gi");
  const out = [];
  let match;
  while ((match = re.exec(xml))) {
    out.push({ attrs: match[1] || "", inner: match[2] });
  }
  return out;
}

export function xmlAttr(attrs, name) {
  const m = String(attrs || "").match(new RegExp(`${name}="([^"]*)"`, "i"));
  return m ? m[1] : null;
}

export function xmlText(xml, tag) {
  const m = String(xml || "").match(new RegExp(`<${tag}(\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"));
  if (!m) return null;
  const value = m[2].replace(/<[^>]+>/g, "").trim();
  return value === "" ? null : decodeXml(value);
}

export function xmlSelf(xml, tag) {
  const block = xmlBlocks(xml, tag)[0];
  return block || null;
}

function decodeXml(value) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}
