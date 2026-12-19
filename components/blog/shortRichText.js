import { PortableText } from "@portabletext/react";

// Renders a field defined with lib/sanity/schemas/shortRichText.js (bold,
// italic, links). Blocks are <span className="block"> instead of <p>, so the
// text can sit inside a <label> or <figcaption>. A plain string (fields saved
// before they became rich text) is shown as is.
const components = {
  block: { normal: ({ children }) => <span className="block">{children}</span> },
  marks: {
    link: ({ children, value }) => {
      const external = !value?.href?.startsWith("/");
      return (
        <a
          href={value?.href}
          target={external ? "_blank" : undefined}
          rel={external ? "noopener noreferrer" : undefined}
          className="font-medium text-red-600 underline hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"
        >
          {children}
        </a>
      );
    },
  },
};

export function hasShortRichText(value) {
  if (typeof value === "string") return value.trim() !== "";
  return Array.isArray(value) && value.length > 0;
}

export default function ShortRichText({ value }) {
  if (typeof value === "string") return value;
  return <PortableText value={value} components={components} />;
}
