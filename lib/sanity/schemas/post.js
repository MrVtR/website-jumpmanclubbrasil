import PatcherCategoryField from "../components/patcherCategoryField";
import shortRichText from "./shortRichText";

export default {
  name: "post",
  title: "Post",
  type: "document",
  initialValue: () => ({
    publishedAt: new Date().toISOString()
  }),
  fields: [
    {
      name: "title",
      title: "Title",
      type: "string"
    },
    {
      name: "slug",
      title: "Slug",
      type: "slug",
      options: {
        source: "title",
        maxLength: 96
      }
    },
    {
      name: "excerpt",
      title: "Excerpt",
      description:
        "The excerpt is used in blog feeds, and also for search results",
      type: "text",
      rows: 3,
      validation: Rule => Rule.max(200)
    },
    {
      name: "author",
      title: "Author",
      type: "reference",
      to: { type: "author" }
    },
    {
      name: "mainImage",
      title: "Main image",
      type: "image",
      fields: [
        // {
        //   name: "caption",
        //   type: "string",
        //   title: "Image caption",
        //   description: "Appears below image.",

        // },
        {
          name: "alt",
          type: "string",
          title: "Alternative text",
          description: "Important for SEO and accessiblity."
        }
      ],
      options: {
        hotspot: true
      }
    },
    {
      name: "categories",
      title: "Categories",
      type: "array",
      of: [{ type: "reference", to: { type: "category" } }]
    },
    {
      name: "publishedAt",
      title: "Published at",
      type: "datetime"
    },
    {
      name: "featured",
      title: "Mark as Featured",
      type: "boolean"
    },
    {
      name: "body",
      title: "Body",
      type: "blockContent"
    },
    {
      name: "tags",
      title: "Tags",
      type: "array",
      of: [{ type: "number" }] // Array of integers
    },
    {
      name: "body2",
      title: "Body2",
      type: "blockContent"
    },
    {
      // Shown on the post below Body2, above the download links, as a
      // carousel under the "Screenshots" header image.
      name: "screenshots",
      title: "Screenshots",
      description:
        "Arraste quantas imagens quiser (pode soltar várias de uma vez). A ordem aqui é a ordem do carrossel; arraste para reordenar.",
      type: "array",
      of: [
        {
          type: "image",
          options: { hotspot: true },
          fields: [
            {
              name: "alt",
              type: "string",
              title: "Texto alternativo",
              description: "Opcional. Descreve a imagem para leitores de tela."
            }
          ]
        }
      ],
      options: { layout: "grid" }
    },
    {
      // Shown on the post below the download links: visitors pick their ISO
      // and apply these patches in their own browser (nothing is uploaded).
      name: "ppfPatcher",
      title: "Patcher PPF",
      description:
        "Só aparece em posts da categoria PlayStation 2. O patcher aparece no post assim que houver pelo menos um patch.",
      type: "object",
      options: { collapsible: true, collapsed: true },
      // Only shown for posts in the categories of lib/sanity/patcherCategories.js
      components: { field: PatcherCategoryField },
      fields: [
        {
          name: "patches",
          title: "Patches",
          description:
            "São aplicados nesta ordem (se dois patches mudarem o mesmo byte, vale o de baixo).",
          type: "array",
          of: [
            {
              type: "object",
              name: "ppfPatch",
              title: "Patch",
              fields: [
                {
                  name: "title",
                  title: "Nome",
                  type: "string",
                  validation: Rule => Rule.required()
                },
                {
                  // Short rich text: only bold, italic and links. Older posts
                  // stored a plain string here; scripts/migrate-ppf-descriptions.mjs
                  // converts them, and components/blog/ppfPatcher.js renders both.
                  name: "description",
                  title: "Descrição",
                  description:
                    "Para criar um link, selecione o texto e clique no ícone de link.",
                  ...shortRichText
                },
                {
                  // Extras such as an HD texture pack: listed with the patches,
                  // but downloaded as they are instead of applied to the ISO.
                  name: "separate",
                  title: "Download separado (não é aplicado na ISO)",
                  description:
                    "Para extras como um pacote de texturas HD. Aparece na lista junto com os patches; se o visitante marcar, é baixado depois da ISO, sem ser aplicado nela. Coloque o link em \"Link do download\", abaixo.",
                  type: "boolean",
                  initialValue: false
                },
                {
                  name: "file",
                  title: "Arquivo .ppf",
                  type: "file",
                  options: { accept: ".ppf" },
                  hidden: ({ parent }) => parent?.separate && !parent?.file?.asset
                },
                {
                  name: "url",
                  title: "…ou link direto do .ppf",
                  description:
                    "Só se não enviar o arquivo acima. O servidor precisa permitir CORS (Access-Control-Allow-Origin), senão o navegador não consegue baixar.",
                  type: "url",
                  // Still shown in a separate download if it was filled in
                  // before "Link do download" existed, so it can be moved.
                  hidden: ({ parent }) => parent?.separate && !parent?.url
                },
                {
                  name: "downloadUrl",
                  title: "Link do download",
                  description:
                    "Link do arquivo, de qualquer site. Link direto no R2 (patches.jumpmanclubbrasil.com.br): o download começa sozinho depois da ISO. Google Drive ou outro site: aparece um botão para o visitante clicar.",
                  type: "url",
                  hidden: ({ parent }) => !parent?.separate
                },
                {
                  name: "required",
                  title: "Obrigatório",
                  description: "Sempre aplicado; o visitante não pode desmarcar.",
                  type: "boolean",
                  initialValue: false,
                  hidden: ({ parent }) => parent?.separate
                },
                {
                  name: "selected",
                  title: "Marcado por padrão",
                  type: "boolean",
                  initialValue: true
                }
              ],
              validation: Rule =>
                Rule.custom(patch => {
                  if (patch?.separate) {
                    return patch?.downloadUrl || patch?.url
                      ? true
                      : "Informe o link do download.";
                  }
                  return patch?.file?.asset || patch?.url
                    ? true
                    : "Envie o arquivo .ppf ou informe um link.";
                }),
              preview: {
                select: {
                  title: "title",
                  fileName: "file.asset.originalFilename",
                  url: "url",
                  downloadUrl: "downloadUrl",
                  required: "required",
                  separate: "separate"
                },
                prepare({ title, fileName, url, downloadUrl, required, separate }) {
                  const tag = separate
                    ? " (download separado)"
                    : required
                    ? " (obrigatório)"
                    : "";
                  return {
                    title: `${title || "Sem nome"}${tag}`,
                    subtitle:
                      (separate && downloadUrl) || fileName || url || "Sem arquivo"
                  };
                }
              }
            }
          ]
        },
        {
          name: "isoName",
          title: "ISO esperada",
          description:
            'Mostrado ao visitante, ex.: "Yu-Gi-Oh! The Duelists of the Roses (USA).iso".',
          type: "string"
        },
        {
          name: "isoSize",
          title: "Tamanho da ISO original (bytes)",
          description: "Opcional. Se o arquivo escolhido tiver outro tamanho, o visitante é avisado.",
          type: "number"
        },
        {
          name: "isoCrc32",
          title: "CRC32 da ISO original",
          description:
            "Opcional (8 dígitos hexadecimais, ex.: C79D9A51). Se preenchido, a ISO é conferida antes de aplicar (leva alguns segundos).",
          type: "string",
          validation: Rule =>
            Rule.regex(/^[0-9a-fA-F]{8}$/, { name: "CRC32" }).warning()
        },
        {
          name: "outputName",
          title: "Nome do arquivo gerado",
          description:
            'Opcional, ex.: "Yu-Gi-Oh! The Duelists of the Roses (PT-BR).iso". Se vazio: nome da ISO + " (Patched)".',
          type: "string"
        }
      ]
    },
    // New Download Links and Captions
    {
      name: "downloadLink1",
      type: "url",
      title: "Download Link 1"
    },
    {
      name: "caption1",
      type: "string",
      title: "Caption for Image 1"
    },
    {
      name: "observation1",
      title: "Observation for Link 1",
      description:
        "Opcional. Aparece abaixo da caption, em letra menor. Para criar um link, selecione o texto e clique no ícone de link.",
      ...shortRichText
    },
    {
      name: "downloadLink2",
      type: "url",
      title: "Download Link 2"
    },
    {
      name: "caption2",
      type: "string",
      title: "Caption for Image 2"
    },
    {
      name: "observation2",
      title: "Observation for Link 2",
      description:
        "Opcional. Aparece abaixo da caption, em letra menor. Para criar um link, selecione o texto e clique no ícone de link.",
      ...shortRichText
    },
    {
      name: "downloadLink3",
      type: "url",
      title: "Download Link 3"
    },
    {
      name: "caption3",
      type: "string",
      title: "Caption for Image 3"
    },
    {
      name: "observation3",
      title: "Observation for Link 3",
      description:
        "Opcional. Aparece abaixo da caption, em letra menor. Para criar um link, selecione o texto e clique no ícone de link.",
      ...shortRichText
    },
    {
      name: "downloadLink4",
      type: "url",
      title: "Download Link 4"
    },
    {
      name: "caption4",
      type: "string",
      title: "Caption for Image 4"
    },
    {
      name: "observation4",
      title: "Observation for Link 4",
      description:
        "Opcional. Aparece abaixo da caption, em letra menor. Para criar um link, selecione o texto e clique no ícone de link.",
      ...shortRichText
    },
	{
      name: "downloadLink5",
      type: "url",
      title: "Download Link 5"
    },
    {
      name: "caption5",
      type: "string",
      title: "Caption for Image 5"
    },
    {
      name: "observation5",
      title: "Observation for Link 5",
      description:
        "Opcional. Aparece abaixo da caption, em letra menor. Para criar um link, selecione o texto e clique no ícone de link.",
      ...shortRichText
    },
    {
      name: "viewCount",
      title: "View Count",
      type: "number",
      initialValue: 0
    },
    {
      // +1 when a visitor clicks one of the download links or gets the ISO
      // from the PPF patcher (once per link per browser session, see
      // app/(website)/post/[slug]/default.js). Filled in by the site only.
      name: "downloadCount",
      title: "Download Count",
      type: "number",
      description:
        "Cliques nos links de download + ISOs geradas pelo patcher PPF. Atualizado pelo site.",
      readOnly: true,
      initialValue: 0
    },{
      name: "likes",
      type: "number",
      title: "Likes",
      initialValue: 0
    }
  ],

  preview: {
    select: {
      title: "title",
      author: "author.name",
      media: "mainImage"
    },
    prepare(selection) {
      const { author } = selection;
      return Object.assign({}, selection, {
        subtitle: author && `by ${author}`
      });
    }
  }
};
