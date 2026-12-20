import { groq } from "next-sanity";

// Get all posts
export const postquery = groq`
*[_type == "post"] | order(publishedAt desc, _createdAt desc) {
  _id,
  _createdAt,
  publishedAt,
  mainImage {
    ...,
    "blurDataURL": asset->metadata.lqip,
    "ImageColor": asset->metadata.palette.dominant.background,
  },
  featured,
  excerpt,
  slug,
  title,
  author-> {
    _id,
    image,
    slug,
    name
  },
  viewCount,
  categories[]->,
  "commentCount": count(*[_type == "comment" && references(^._id)]),
  likes
}
`;
// Get all posts with 0..limit
export const limitquery = groq`
*[_type == "post"] | order(publishedAt desc, _createdAt desc) [0..$limit] {
  ...,
  author->,
  categories[]->
}
`;
// [(($pageIndex - 1) * 10)...$pageIndex * 10]{
// Get subsequent paginated posts
export const paginatedquery = groq`
*[_type == "post"] | order(publishedAt desc, _createdAt desc) [$pageIndex...$limit] {
  ...,
  author->,
  categories[]->
}
`;

// Get Site Config
export const configQuery = groq`
*[_type == "settings"][0] {
  ...,
}
`;

// Single Post
export const singlequery = groq`
*[_type == "post" && slug.current == $slug][0] {
  ...,
  body[]{
    ...,
    markDefs[]{
      ...,
      _type == "internalLink" => {
        "slug": @.reference->slug
      }
    }
  },
  author->,
  categories[]->,
  ppfPatcher{
    ...,
    patches[]{
      _key,
      title,
      description,
      required,
      selected,
      separate,
      "url": select(
        separate == true => coalesce(downloadUrl, url),
        coalesce(file.asset->url, url)
      ),
      "size": file.asset->size
    }
  },
  "estReadingTime": round(length(pt::text(body)) / 5 / 180 ),
  "related": *[_type == "post" && count(categories[@._ref in ^.^.categories[]._ref]) > 0 ] | order(publishedAt desc, _createdAt desc) [0...5] {
    title,
    slug,
    "date": coalesce(publishedAt,_createdAt),
    "image": mainImage
  },
}
`;

// Paths for generateStaticParams
export const pathquery = groq`
*[_type == "post" && defined(slug.current)][].slug.current
`;
export const catpathquery = groq`
*[_type == "category" && defined(slug.current)][].slug.current
`;
export const authorsquery = groq`
*[_type == "author" && defined(slug.current)][].slug.current
`;

// Get Posts by Authors
export const postsbyauthorquery = groq`
*[_type == "post" && $slug match author->slug.current] 
| order(publishedAt desc) {
  ...,
  author->,
  categories[]->,
}
`;

// Get Posts by Category
export const postsbycatquery = groq`
*[_type == "post" && $slug in categories[]->slug.current ] 
| order(publishedAt desc) {
  ...,
  author->,
  categories[]->,
  "commentCount": count(*[_type == "comment" && references(^._id)]),
}
`;

// Get top 5 categories
export const catquery = groq`*[_type == "category"] {
  ...,
  "count": count(*[_type == "post" && references(^._id)])
} | order(count desc) [0...5]`;

export const searchquery = groq`
*[_type == "post" && _score > 0]
| score(title match $searchText || excerpt match $searchText || pt::text(body) match $searchText)
| order(_score desc)
{
  _score,
  _id,
  _createdAt,
  publishedAt,
  mainImage {
    ...,
    "blurDataURL": asset->metadata.lqip,
    "ImageColor": asset->metadata.palette.dominant.background,
  },
  title,
  slug,
  excerpt,
  author-> {
    _id,
    image,
    slug,
    name
  },
  viewCount,
  categories[]->,
  "commentCount": count(*[_type == "comment" && references(^._id)]),
  likes
}`;

// Get all Authors
export const allauthorsquery = groq`
*[_type == "author"] {
 ...,
 'slug': slug.current,
}
`;

export const commentsByPostQuery = groq`
*[_type == "comment" && post._ref == $postId] | order(createdAt desc) {
  _id,
  author,
  text,
  createdAt,
  "parent": parent._ref // ✅ Get parent comment ID
}
`;

export const postsByYearQuery = groq`
*[_type == "post"  && 
  (
    !$year ||
    (
      dateTime(publishedAt) >= dateTime(string($year)+"-01-01T00:00:00Z") &&
      dateTime(publishedAt) < dateTime(string($year+1)+"-01-01T00:00:00Z")
    )
  )
]{
  ...,
  "author": author->,
  "categories": categories[]->,
  "commentCount": count(*[_type == "comment" && references(^._id)])
}
`;

export const AllYearsPosts = groq`
*[_type == "post"] | order(publishedAt desc) { publishedAt }
`;

// "Conteúdo Popular" in the right sidebar (rendered on the server, see
// getTopPosts in client.ts).
export const topPostsQuery = groq`
*[_type == "post" && defined(slug.current)] | order(viewCount desc)[0...5] {
  title,
  "slug": slug.current,
  mainImage
}
`;
