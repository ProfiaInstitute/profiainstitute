const patterns: Record<string, string> = {
  "0": "nnnwwnwnn",
  "1": "wnnwnnnnw",
  "2": "nnwwnnnnw",
  "3": "wnwwnnnnn",
  "4": "nnnwwnnnw",
  "5": "wnnwwnnnn",
  "6": "nnwwwnnnn",
  "7": "nnnwnnwnw",
  "8": "wnnwnnwnn",
  "9": "nnwwnnwnn",
  A: "wnnnnwnnw",
  B: "nnwnnwnnw",
  C: "wnwnnwnnn",
  D: "nnnnwwnnw",
  E: "wnnnwwnnn",
  F: "nnwnwwnnn",
  G: "nnnnnwwnw",
  H: "wnnnnwwnn",
  I: "nnwnnwwnn",
  J: "nnnnwwwnn",
  K: "wnnnnnnww",
  L: "nnwnnnnww",
  M: "wnwnnnnwn",
  N: "nnnnwnnww",
  O: "wnnnwnnwn",
  P: "nnwnwnnwn",
  Q: "nnnnnnwww",
  R: "wnnnnnwwn",
  S: "nnwnnnwwn",
  T: "nnnnwnwwn",
  U: "wwnnnnnnw",
  V: "nwwnnnnnw",
  W: "wwwnnnnnn",
  X: "nwnnwnnnw",
  Y: "wwnnwnnnn",
  Z: "nwwnwnnnn",
  "-": "nwnnnnwnw",
  "*": "nwnnwnwnn",
};

export type BarcodeBar = { x: number; width: number };
export type Code39Barcode = { bars: BarcodeBar[]; width: number };

export function encodeCode39(value: string): Code39Barcode {
  const normalized = value.trim().toUpperCase();
  if (!normalized || !/^[A-Z0-9 -]+$/.test(normalized)) {
    throw new Error(
      "Code 39 barcode values can only contain letters, numbers, spaces, and hyphens.",
    );
  }

  const encoded = `*${normalized}*`;
  const bars: BarcodeBar[] = [];
  let x = 10;

  for (let characterIndex = 0; characterIndex < encoded.length; characterIndex += 1) {
    const pattern = patterns[encoded[characterIndex] ?? ""];
    if (!pattern) throw new Error("The barcode contains a character that Code 39 cannot encode.");

    for (let elementIndex = 0; elementIndex < pattern.length; elementIndex += 1) {
      const width = pattern[elementIndex] === "w" ? 3 : 1;
      if (elementIndex % 2 === 0) bars.push({ x, width });
      x += width;
    }

    if (characterIndex < encoded.length - 1) x += 1;
  }

  return { bars, width: x + 10 };
}
