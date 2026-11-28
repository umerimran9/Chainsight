export function splitGeminiNarrative(description: string) {
  const markers = [...description.matchAll(/(?:\*\*)?\bStep[ \t]+(\d+)(?:\*\*)?[ \t]*[:.\u2013\u2014-](?:\*\*)?\s*/gi)];
  const first = markers[0];
  return {
    introduction: description.slice(0, first?.index ?? description.length).trim(),
    steps: markers.map((marker, index) => ({
      number: marker[1]!,
      text: description.slice(marker.index + marker[0].length, markers[index + 1]?.index).trim(),
    })),
  };
}
