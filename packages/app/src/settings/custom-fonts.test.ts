import { describe, expect, test } from "bun:test"
import {
  deriveCustomFontFamily,
  extractSfntFamilyName,
  formatFontSizeLabel,
  isSupportedFontFileName,
  resolveUniqueCustomFontFamily,
} from "./custom-fonts"

function buildMinimalSfntWithName(familyName: string): ArrayBuffer {
  const utf16Bytes = new Uint8Array(familyName.length * 2)

  for (let i = 0; i < familyName.length; i++) {
    const code = familyName.charCodeAt(i)
    utf16Bytes[i * 2] = (code >> 8) & 0xff
    utf16Bytes[i * 2 + 1] = code & 0xff
  }

  const tableHeaderSize = 6 + 12
  const nameTableLength = tableHeaderSize + utf16Bytes.length
  const nameTableOffset = 12 + 16
  const buffer = new ArrayBuffer(nameTableOffset + nameTableLength)
  const view = new DataView(buffer)

  // SFNT header (TTF magic 0x00010000, 1 table)
  view.setUint32(0, 0x00010000, false)
  view.setUint16(4, 1, false)

  // Directory entry for "name"
  view.setUint32(12, 0x6e616d65, false)
  view.setUint32(20, nameTableOffset, false)
  view.setUint32(24, nameTableLength, false)

  // name table header: format 0, count 1, stringOffset
  view.setUint16(nameTableOffset, 0, false)
  view.setUint16(nameTableOffset + 2, 1, false)
  view.setUint16(nameTableOffset + 4, tableHeaderSize, false)

  // name record: platform 3 (Windows), encoding 1 (Unicode BMP), lang 0x0409, nameID 1 (Family)
  const rec = nameTableOffset + 6
  view.setUint16(rec, 3, false)
  view.setUint16(rec + 2, 1, false)
  view.setUint16(rec + 4, 0x0409, false)
  view.setUint16(rec + 6, 1, false)
  view.setUint16(rec + 8, utf16Bytes.length, false)
  view.setUint16(rec + 10, 0, false)

  new Uint8Array(buffer, nameTableOffset + tableHeaderSize).set(utf16Bytes)
  return buffer
}

describe("custom-fonts helpers", () => {
  test("validates supported font file extensions cleanly", () => {
    expect(isSupportedFontFileName("JetBrainsMono.ttf")).toBe(true)
    expect(isSupportedFontFileName("MyFont.WOFF2")).toBe(true)
    expect(isSupportedFontFileName("display.otf")).toBe(true)
    expect(isSupportedFontFileName("legacy.woff")).toBe(true)
    expect(isSupportedFontFileName("font.png")).toBe(false)
    expect(isSupportedFontFileName("theme.json")).toBe(false)
  })

  test("derives clean family name from filenames and deduplicates", () => {
    expect(deriveCustomFontFamily("Geist_Mono-Regular.woff2")).toBe("Geist Mono Regular")
    expect(
      resolveUniqueCustomFontFamily("Geist Mono", [
        { id: "1", family: "Geist Mono", fileName: "a.ttf", sizeBytes: 100, uploadedAt: 1 },
      ]),
    ).toBe("Geist Mono (2)")
  })

  test("extracts UTF-16BE SFNT font family name from TTF binary", () => {
    const sfnt = buildMinimalSfntWithName("Larp Custom Sans")

    expect(extractSfntFamilyName(sfnt)).toBe("Larp Custom Sans")
  })

  test("formats file size labels in KB and MB", () => {
    expect(formatFontSizeLabel(64 * 1024)).toBe("64 KB")
    expect(formatFontSizeLabel(2.5 * 1024 * 1024)).toBe("2.5 MB")
  })
})
