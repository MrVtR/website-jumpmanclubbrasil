import { useEffect, useMemo, useState } from "react";
import { useClient, useFormValue } from "sanity";
import { PATCHER_CATEGORY_SLUGS } from "../patcherCategories";

/**
 * Shows the field only when the post has one of PATCHER_CATEGORY_SLUGS.
 * A schema `hidden` callback can't do this: the post only holds the category
 * IDs, so the slugs have to be looked up.
 */
export default function PatcherCategoryField(props) {
  const categories = useFormValue(["categories"]);
  const client = useClient({ apiVersion: "2023-03-25" });
  const [show, setShow] = useState(false);

  const ids = useMemo(
    () => (categories || []).map((category) => category?._ref).filter(Boolean),
    [categories]
  );
  const idsKey = ids.join(",");

  useEffect(() => {
    if (!ids.length) {
      setShow(false);
      return undefined;
    }
    let current = true;
    client
      .fetch(
        `count(*[_type == "category" && _id in $ids && slug.current in $slugs]) > 0`,
        {
          ids: [...ids, ...ids.map((id) => `drafts.${id}`)],
          slugs: PATCHER_CATEGORY_SLUGS,
        }
      )
      .then((found) => current && setShow(Boolean(found)))
      .catch(() => current && setShow(false));
    return () => {
      current = false;
    };
    // idsKey stands for ids: the array is new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, idsKey]);

  return show ? props.renderDefault(props) : null;
}
