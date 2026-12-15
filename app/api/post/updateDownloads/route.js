import { NextResponse } from "next/server";
import { createClient } from "@sanity/client";

const client = createClient({
  projectId: process.env.SANITY_STUDIO_PROJECT_ID,
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET,
  useCdn: false,
  token: process.env.SANITY_API_TOKEN,
  apiVersion: "2023-01-01"
});

// Adds 1 to the post's downloadCount. Called by the post page when a visitor
// clicks a download link or gets the patched ISO from the PPF patcher.
export async function POST(req) {
  try {
    const { postId } = await req.json();

    // Only published posts: no drafts, no other document types.
    if (typeof postId !== "string" || !postId || postId.startsWith("drafts.")) {
      return NextResponse.json({ error: "Missing postId" }, { status: 400 });
    }
    const isPost = await client.fetch(
      `count(*[_type == "post" && _id == $postId]) > 0`,
      { postId }
    );
    if (!isPost) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    // One atomic request: Sanity increments the counter itself, so
    // simultaneous downloads are never lost.
    const post = await client
      .patch(postId)
      .setIfMissing({ downloadCount: 0 })
      .inc({ downloadCount: 1 })
      .commit();

    return NextResponse.json(
      { downloadCount: post.downloadCount },
      { status: 200 }
    );
  } catch (error) {
    console.error("Error updating downloads:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 }
    );
  }
}
