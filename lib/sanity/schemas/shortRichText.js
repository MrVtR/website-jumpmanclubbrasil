/**
 * Short rich text for small fields: plain paragraphs with bold, italic and
 * links only (no headings, lists or images). Rendered by
 * components/blog/shortRichText.js.
 *
 *   { name: "x", title: "X", ...shortRichText }
 */
const shortRichText = {
  type: "array",
  of: [
    {
      type: "block",
      styles: [{ title: "Normal", value: "normal" }],
      lists: [],
      marks: {
        decorators: [
          { title: "Negrito", value: "strong" },
          { title: "Itálico", value: "em" }
        ],
        annotations: [
          {
            name: "link",
            title: "Link",
            type: "object",
            fields: [
              {
                name: "href",
                title: "URL",
                type: "url",
                validation: Rule =>
                  Rule.required().uri({
                    scheme: ["http", "https", "mailto"],
                    allowRelative: true
                  })
              }
            ]
          }
        ]
      }
    }
  ]
};

export default shortRichText;
