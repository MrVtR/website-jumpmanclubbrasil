"use client";
import Image from "next/image";
import Link from "next/link";
import Container from "@/components/container";
import { PortableText } from "@/lib/sanity/plugins/portabletext";
import { urlForImage } from "@/lib/sanity/image";
import { parseISO, format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { useCallback, useEffect, useState } from "react";
import CategoryLabel from "@/components/blog/category";
import AuthorCard from "@/components/blog/authorCard";
import { getPostBySlug, getCommentsByPostId } from "@/lib/sanity/client";
import CommentSection from "@/components/CommentSection";
import ScreenshotGallery from "@/components/blog/screenshotGallery";
import PpfPatcher from "@/components/blog/ppfPatcher";
import ShortRichText, { hasShortRichText } from "@/components/blog/shortRichText";
import { PATCHER_CATEGORY_SLUGS } from "@/lib/sanity/patcherCategories";

const STATIC_IMAGES = [
  {
    src: "/static/image1.webp",
    linkKey: "downloadLink1",
    captionKey: "caption1",
    observationKey: "observation1",
  },
  {
    src: "/static/image2.webp",
    linkKey: "downloadLink2",
    captionKey: "caption2",
    observationKey: "observation2",
  },
  {
    src: "/static/image3.webp",
    linkKey: "downloadLink3",
    captionKey: "caption3",
    observationKey: "observation3",
  },
  {
    src: "/static/image4.webp",
    linkKey: "downloadLink4",
    captionKey: "caption4",
    observationKey: "observation4",
  },
  {
    src: "/static/image5.webp",
    linkKey: "downloadLink5",
    captionKey: "caption5",
    observationKey: "observation5",
  },
];

// sessionStorage that never throws (private mode, blocked storage...).
const storage = {
  get(key) {
    try {
      return window.sessionStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      window.sessionStorage.setItem(key, value);
    } catch {}
  },
  remove(key) {
    try {
      window.sessionStorage.removeItem(key);
    } catch {}
  },
};

// Adds 1 to the post's download counter in Sanity. `target` is what was
// downloaded (a download link or the patcher): each one counts once per browser
// session, so clicking the same link again doesn't inflate the number.
function countDownload(postId, target) {
  const countedKey = `downloaded:${postId}:${target}`;
  if (!postId || storage.get(countedKey)) return;
  storage.set(countedKey, "1");

  // keepalive: the request still finishes if the click leaves the page.
  fetch("/api/post/updateDownloads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ postId }),
    keepalive: true,
  })
    .then(response => {
      if (!response.ok) throw new Error("Failed to update downloads");
    })
    .catch(error => {
      console.error("Error updating downloads:", error);
      storage.remove(countedKey); // Not counted: count it on the next click
    });
}

export default function Post(props) {
  const { post } = props;
  const slug = post?.slug;
  const [views, setViews] = useState(post.viewCount || 0);
  const [loadingViews, setLoadingViews] = useState(true); // New loading state for views

  const [loading, setLoading] = useState(true);

  const [comments, setComments] = useState([]);

  // Fetches comments from the live Sanity API (no cache). Also called by
  // CommentSection after a new comment is published.
  const fetchComments = useCallback(async () => {
    try {
      const fetchedComments = await getCommentsByPostId(post._id);
      setComments(fetchedComments);
    } catch (error) {
      console.error("Failed to fetch comments:", error);
    }
  }, [post._id]);

  // ✅ Fetch comments dynamically on component mount
  useEffect(() => {
    fetchComments();
  }, [fetchComments]); // ✅ Re-fetch when the post changes

  // Count a view only once per browser session for each post: refreshing or
  // coming back to the same post doesn't call the API (or write to Sanity) again.
  useEffect(() => {
    const countedKey = `viewed:${post._id}`;
    const countKey = `views:${post._id}`;

    if (storage.get(countedKey)) {
      // Already counted in this session: show the latest number we know
      // (the cached page may hold an older count).
      const known = Number(storage.get(countKey)) || 0;
      setViews(current => Math.max(current, known));
      setLoadingViews(false);
      return;
    }

    // Mark before the request so a double render can't count twice.
    storage.set(countedKey, "1");

    const updateViews = async () => {
      try {
        const response = await fetch("/api/post/updateViews", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ postId: post._id }),
        });

        if (!response.ok) throw new Error("Failed to update views");

        const data = await response.json();
        setViews(data.viewCount);
        storage.set(countKey, String(data.viewCount));
      } catch (error) {
        console.error("Error updating views:", error);
        storage.remove(countedKey); // Not counted: try again next visit
      } finally {
        setLoadingViews(false);
      }
    };

    updateViews();
  }, [post._id]);

  const imageProps = post?.mainImage ? urlForImage(post?.mainImage) : null;

  const AuthorimageProps = post?.author?.image
    ? urlForImage(post.author.image)
    : null;

  return (
    <div
      style={{
        backgroundColor: "rgb(0, 0, 0, 0.1)",
        borderRadius: "15px",
        padding: "0 20px 20px 20px",
      }}
      className="my-8"
    >
      <Container>
        <div className="mx-auto max-w-screen-md ">
          <div className="flex justify-center">
            <CategoryLabel categories={post.categories} />
          </div>
          <h1 className="text-brand-primary mb-3 mt-2 text-center text-3xl font-semibold tracking-tight dark:text-white lg:text-4xl lg:leading-snug">
            {post.title}
          </h1>

          <div className="mt-3 flex flex-col items-center justify-center space-x-3 text-gray-500 ">
            <div className="flex items-center gap-3">
              <div className="relative h-10 w-10 flex-shrink-0">
                {AuthorimageProps && (
                  <Link prefetch={false} href={`/author/${post.author.slug.current}`}>
                    <Image
                      src={AuthorimageProps.src}
                      alt={post?.author?.name}
                      className="rounded-full object-cover"
                      fill
                      sizes="40px"
                    />
                  </Link>
                )}
              </div>
              <div>
                <p className="text-gray-800 dark:text-gray-400">
                  <Link prefetch={false} href={`/author/${post.author.slug.current}`}>
                    {post.author.name}
                  </Link>
                </p>
                <div className="flex items-center space-x-2 text-sm">
                  <time
                    className="text-gray-500 dark:text-gray-400"
                    dateTime={post?.publishedAt || post._createdAt}
                  >
                    {format(
                      parseISO(post?.publishedAt || post._createdAt),
                      "dd 'de' MMMM 'de' yyyy",
                      { locale: ptBR }
                    )}
                  </time>
                  <span>· {post.estReadingTime || "5"} min read</span>
                </div>
              </div>
            </div>
            <p className="self-end text-[14px] lg:text-[16px]">
              {loadingViews
                ? ""
                : `👀 ${views} ${views === 1 ? "visualização" : "visualizações"}`}
            </p>
          </div>
        </div>
      </Container>

      <div className="relative z-0 mx-auto flex max-w-screen-lg items-center justify-center overflow-hidden lg:rounded-lg">
        {imageProps && (
          <Image
            src={imageProps.src}
            alt={post.mainImage?.alt || "Thumbnail"}
            loading="eager"
            width={Math.floor(
              imageProps.height * ((imageProps.width / imageProps.height) * 0.8)
            )} // Calculate width based on 70% height and aspect ratio
            height={Math.floor(imageProps.height * 0.8)} // Set the image height to 70% of the original height
            className="object-contain"
          />
        )}
      </div>

      <Container>
        <article className="mx-auto max-w-screen-md ">
          <div className="prose mx-auto max-w-screen-md dark:prose-invert prose-a:text-blue-600">
            {post.body && <PortableText value={post.body} />}
            <div
              className="grid grid-cols-2 items-center justify-center gap-4"
              style={{
                columnGap: "3rem",
              }}
            >
              {post.tags &&
                post.tags.map((tag) => (
                  <div key={tag}>
                    <img
                      src={`/profile/${tag}.png`}
                      alt={`Profile ${tag}`}
                      style={{
                        display: "block",
                        marginTop: "-20px",
                      }}
                    />
                  </div>
                ))}
            </div>
            {post.body2 && <PortableText value={post.body2} />}
            {post.screenshots?.some(image => image?.asset) && (
              <>
                <img
                  src="/static/screenshots.webp"
                  alt="Screenshots"
                  width={567}
                  height={197}
                  loading="lazy"
                />
                <ScreenshotGallery images={post.screenshots} />
              </>
            )}
            {post.downloadLink1 && (
              <img src="/static/baixar.webp" alt="DownloadLabel" />
            )}
            <div
              className="grid grid-cols-2 items-center justify-center gap-4"
              style={{
                marginTop: "-50px",
              }}
            >
              {STATIC_IMAGES.map(
                (image, index) =>
                  post[image.linkKey] && (
                    <div
                      key={index}
                      className="flex flex-col items-center justify-center"
                    >
                      <a
                        href={post[image.linkKey]}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex justify-center"
                        onClick={() => countDownload(post._id, image.linkKey)}
                        onAuxClick={event => {
                          // Middle click (open in a new tab)
                          if (event.button === 1) {
                            countDownload(post._id, image.linkKey);
                          }
                        }}
                      >
                        <img
                          src={image.src}
                          alt={`Download ${index + 1}`}
                          className="mb-2"
                        />
                      </a>
                      {post[image.captionKey] && (
                        <figcaption
                          className="prose text-center text-lg font-bold text-gray-800 dark:text-gray-400"
                          style={{
                            marginTop: "0px",
                          }}
                        >
                          {post[image.captionKey]}
                        </figcaption>
                      )}
                      {hasShortRichText(post[image.observationKey]) && (
                        <div className="mt-1 max-w-xs text-center text-sm text-gray-600 dark:text-gray-400">
                          <ShortRichText value={post[image.observationKey]} />
                        </div>
                      )}
                    </div>
                  )
              )}
            </div>
            {post.ppfPatcher?.patches?.some(patch => patch?.url && !patch.separate) &&
              post.categories?.some(category =>
                PATCHER_CATEGORY_SLUGS.includes(category?.slug?.current)
              ) && (
              <PpfPatcher
                patcher={post.ppfPatcher}
                onDownload={target => countDownload(post._id, target || "ppfPatcher")}
              />
            )}
          </div>
          <div className="mt-10 flex justify-center">
            <Link prefetch={false}
              href="/"
              className="relative inline-flex items-center gap-1 rounded-2xl border border-gray-300 bg-white px-3 py-2 pl-4 text-sm font-medium text-gray-500 hover:bg-gray-50 focus:z-20 disabled:pointer-events-none disabled:opacity-40 dark:border-gray-500 dark:bg-gray-800 dark:text-gray-300"
            >
              <span>Voltar para a Página Inicial</span>
            </Link>
          </div>
          {post.author && <AuthorCard author={post.author} />}
        </article>
      </Container>
      <CommentSection
        postId={post._id}
        comments={comments}
        onCommentPosted={fetchComments}
      />
    </div>
  );
}
