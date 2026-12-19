"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildPatchedImage,
  checkPatchAgainstImage,
  crc32OfBlob,
  crcToHex,
  downloadPatch,
  formatBytes,
  parsePpf,
} from "@/lib/ppf";
import { PortableText } from "@portabletext/react";

// A patch description is rich text (bold, italic, links); older posts still
// hold a plain string. It sits inside the checkbox's <label>, so blocks are
// <span>s, not <p>s. Clicking a link opens it without toggling the checkbox.
const descriptionComponents = {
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

function hasDescription(description) {
  if (typeof description === "string") return description.trim() !== "";
  return Array.isArray(description) && description.length > 0;
}

/**
 * Applies the post's PPF patches to the visitor's ISO, entirely in the browser:
 * the ISO is never uploaded, and the patched ISO is assembled from slices of the
 * visitor's own file (see lib/ppf.js), so a 2 GB image is ready in seconds.
 *
 * `patcher` is the post's `ppfPatcher` field (see lib/sanity/schemas/post.js).
 * `onDownload` is called when the patched ISO is handed to the visitor (the
 * automatic download and each click on the "Baixar" button).
 */
export default function PpfPatcher({ patcher, onDownload }) {
  const patches = useMemo(
    () => (patcher?.patches || []).filter((patch) => patch?.url),
    [patcher]
  );
  const expectedCrc = /^[0-9a-f]{8}$/i.test(patcher?.isoCrc32 || "")
    ? patcher.isoCrc32.toUpperCase()
    : null;

  const [iso, setIso] = useState(null);
  const [selected, setSelected] = useState(
    () => new Set(patches.filter((p) => p.required || p.selected).map((p) => p._key))
  );
  const [verify, setVerify] = useState(true);
  const [status, setStatus] = useState("idle"); // idle | working | warning | done | error
  const [progress, setProgress] = useState({ label: "", value: 0 });
  const [problems, setProblems] = useState([]);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null); // { url, name, size }
  const [dragging, setDragging] = useState(false);

  const abortRef = useRef(null);
  const crcCache = useRef(new WeakMap()); // File -> CRC32, so re-applying doesn't read the ISO again
  const resultUrl = useRef(null);

  const clearResult = useCallback(() => {
    if (resultUrl.current) URL.revokeObjectURL(resultUrl.current);
    resultUrl.current = null;
    setResult(null);
  }, []);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      if (resultUrl.current) URL.revokeObjectURL(resultUrl.current);
    },
    []
  );

  const reset = () => {
    abortRef.current?.abort();
    clearResult();
    setStatus("idle");
    setProblems([]);
    setError("");
  };

  const chooseIso = (file) => {
    if (!file) return;
    reset();
    setIso(file);
  };

  const toggle = (patch) => {
    if (patch.required) return;
    reset();
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(patch._key)) next.delete(patch._key);
      else next.add(patch._key);
      return next;
    });
  };

  const chosen = patches.filter((p) => p.required || selected.has(p._key));

  const outputName = () => {
    if (patcher?.outputName) return patcher.outputName;
    const dot = iso.name.lastIndexOf(".");
    return dot > 0
      ? `${iso.name.slice(0, dot)} (Patched)${iso.name.slice(dot)}`
      : `${iso.name} (Patched)`;
  };

  async function apply(skipChecks = false) {
    if (!iso || !chosen.length) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;

    clearResult();
    setProblems([]);
    setError("");
    setStatus("working");

    try {
      // 1. Download and read the chosen patches.
      const parsed = [];
      for (const [i, patch] of chosen.entries()) {
        const label =
          chosen.length > 1
            ? `Baixando patch ${i + 1} de ${chosen.length}: ${patch.title}`
            : `Baixando patch: ${patch.title}`;
        setProgress({ label, value: 0 });
        const bytes = await downloadPatch(patch.url, {
          signal,
          expectedSize: patch.size,
          onProgress: (value) => setProgress({ label, value }),
        });
        parsed.push(parsePpf(bytes, patch.title));
      }

      // 2. Is this the right ISO?
      if (!skipChecks) {
        const found = [];
        if (patcher?.isoSize && iso.size !== patcher.isoSize) {
          found.push(
            `O arquivo escolhido tem ${formatBytes(iso.size)}, mas a ISO original tem ${formatBytes(patcher.isoSize)}.`
          );
        }
        for (const patch of parsed) {
          found.push(...(await checkPatchAgainstImage(patch, iso)));
        }
        if (!found.length && expectedCrc && verify) {
          let crc = crcCache.current.get(iso);
          if (crc === undefined) {
            const label = "Conferindo a ISO (CRC32)";
            setProgress({ label, value: 0 });
            crc = await crc32OfBlob(iso, {
              signal,
              onProgress: (value) => setProgress({ label, value }),
            });
            crcCache.current.set(iso, crc);
          }
          if (crcToHex(crc) !== expectedCrc) {
            found.push(
              `O CRC32 da sua ISO é ${crcToHex(crc)}, mas o da ISO original é ${expectedCrc}. Ela pode ser de outra região/versão, estar modificada ou corrompida.`
            );
          }
        }
        if (found.length) {
          setProblems(found);
          setStatus("warning");
          return;
        }
      }

      // 3. Build the patched ISO.
      const label = "Aplicando patches";
      setProgress({ label, value: 0 });
      const blob = await buildPatchedImage(iso, parsed, {
        signal,
        onProgress: (value) => setProgress({ label, value }),
      });

      const url = URL.createObjectURL(blob);
      resultUrl.current = url;
      const name = outputName();
      setResult({ url, name, size: blob.size });
      setStatus("done");

      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      onDownload?.();
    } catch (err) {
      if (signal.aborted) return;
      console.error(err);
      setError(
        err?.name === "PpfError"
          ? err.message
          : "Não foi possível ler a ISO ou aplicar os patches. Escolha o arquivo de novo e tente outra vez."
      );
      setStatus("error");
    }
  }

  if (!patches.length) return null;

  const working = status === "working";
  const percent = Math.round(progress.value * 100);

  return (
    <section className="not-prose my-10 w-full rounded-2xl border border-gray-200 bg-white/70 p-5 text-gray-800 shadow-sm dark:border-gray-700 dark:bg-gray-900/60 dark:text-gray-200 sm:p-6">
      <h2 className="text-center text-2xl font-bold tracking-tight">
        Aplique seu patch de tradução direto pelo navegador!
      </h2>
      <p className="mx-auto mt-2 max-w-prose text-center text-sm text-gray-600 dark:text-gray-400">
        Sua ISO não é enviada para lugar nenhum e você não precisa se preocupar em baixar programas extras: tudo acontece aqui no seu
        computador pelo nosso website.
      </p>

      {/* 1. ISO */}
      <Step number={1} title="Escolha sua ISO">
        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (!working) chooseIso(e.dataTransfer.files?.[0]);
          }}
          className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors ${
            dragging
              ? "border-red-500 bg-red-50 dark:bg-red-950/30"
              : "border-gray-300 hover:border-red-400 dark:border-gray-600"
          } ${working ? "pointer-events-none opacity-60" : ""}`}
        >
          <input
            type="file"
            accept=".iso,.bin,.img"
            className="sr-only"
            disabled={working}
            onChange={(e) => {
              chooseIso(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          {iso ? (
            <>
              <span className="break-all font-semibold">{iso.name}</span>
              <span className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                {formatBytes(iso.size)} · clique para trocar
              </span>
            </>
          ) : (
            <>
              <span className="font-semibold">
                Clique para escolher ou arraste a ISO aqui
              </span>
              {patcher?.isoName && (
                <span className="mt-1 break-all text-sm text-gray-500 dark:text-gray-400">
                  {patcher.isoName}
                </span>
              )}
            </>
          )}
        </label>
      </Step>

      {/* 2. Patches */}
      <Step number={2} title={patches.length > 1 ? "Escolha os patches" : "Patch"}>
        <ul className="space-y-2">
          {patches.map((patch) => {
            const checked = patch.required || selected.has(patch._key);
            return (
              <li key={patch._key}>
                <label
                  className={`flex gap-3 rounded-xl border p-3 transition-colors ${
                    checked
                      ? "border-red-400 bg-red-50/60 dark:border-red-700 dark:bg-red-950/20"
                      : "border-gray-200 dark:border-gray-700"
                  } ${patch.required || working ? "cursor-default" : "cursor-pointer"}`}
                >
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 flex-shrink-0 accent-red-600"
                    checked={checked}
                    disabled={patch.required || working}
                    onChange={() => toggle(patch)}
                  />
                  <span className="min-w-0">
                    <span className="font-semibold">{patch.title}</span>
                    {patch.required && (
                      <span className="ml-2 rounded-full bg-gray-200 px-2 py-0.5 text-xs dark:bg-gray-700">
                        obrigatório
                      </span>
                    )}
                    {patch.size > 0 && (
                      <span className="ml-2 text-xs text-gray-500 dark:text-gray-400">
                        {formatBytes(patch.size)}
                      </span>
                    )}
                    {hasDescription(patch.description) && (
                      <span className="mt-0.5 block text-sm text-gray-600 dark:text-gray-400">
                        {typeof patch.description === "string" ? (
                          patch.description
                        ) : (
                          <PortableText
                            value={patch.description}
                            components={descriptionComponents}
                          />
                        )}
                      </span>
                    )}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        {expectedCrc && (
          <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
            <input
              type="checkbox"
              className="h-4 w-4 accent-red-600"
              checked={verify}
              disabled={working}
              onChange={(e) => {
                reset();
                setVerify(e.target.checked);
              }}
            />
            Conferir se a ISO é a original antes de aplicar (recomendado)
          </label>
        )}
      </Step>

      {/* 3. Apply */}
      <Step number={3} title="Aplicar e baixar" last>
        {status !== "working" && status !== "done" && (
          <button
            type="button"
            onClick={() => apply(false)}
            disabled={!iso || !chosen.length}
            className="w-full rounded-xl bg-red-600 px-4 py-3 font-semibold text-white shadow transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-gray-300 disabled:text-gray-500 dark:disabled:bg-gray-700 dark:disabled:text-gray-400"
          >
            {!iso
              ? "Escolha a ISO primeiro"
              : !chosen.length
              ? "Escolha pelo menos um patch"
              : chosen.length > 1
              ? `Aplicar ${chosen.length} patches`
              : "Aplicar patch"}
          </button>
        )}

        {working && (
          <div role="status" aria-live="polite">
            <div className="mb-1 flex justify-between gap-3 text-sm">
              <span className="truncate">{progress.label}…</span>
              <span className="tabular-nums">{percent}%</span>
            </div>
            <div className="h-3 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
              <div
                className="h-full rounded-full bg-red-600 transition-[width] duration-200"
                style={{ width: `${percent}%` }}
              />
            </div>
            <button
              type="button"
              onClick={reset}
              className="mt-3 text-sm text-gray-500 underline hover:text-red-600 dark:text-gray-400"
            >
              Cancelar
            </button>
          </div>
        )}

        {status === "warning" && (
          <div className="mt-3 rounded-xl border border-amber-400 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-200">
            <p className="font-semibold">Esta não parece ser a ISO certa:</p>
            <ul className="mt-1 list-disc space-y-1 pl-5">
              {problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
            <p className="mt-2">
              O jogo patcheado pode não funcionar. Use a ISO original sem
              modificações{patcher?.isoName ? ` (${patcher.isoName})` : ""}.
            </p>
            <button
              type="button"
              onClick={() => apply(true)}
              className="mt-3 rounded-lg border border-amber-500 px-3 py-1.5 font-semibold hover:bg-amber-100 dark:hover:bg-amber-900/40"
            >
              Aplicar mesmo assim
            </button>
          </div>
        )}

        {status === "error" && (
          <p className="mt-3 rounded-xl border border-red-400 bg-red-50 p-4 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/30 dark:text-red-200">
            {error}
          </p>
        )}

        {status === "done" && result && (
          <div className="rounded-xl border border-green-500 bg-green-50 p-4 text-center dark:border-green-700 dark:bg-green-950/30">
            <p className="font-semibold text-green-800 dark:text-green-300">
              Pronto! O download deve começar sozinho.
            </p>
            <a
              href={result.url}
              download={result.name}
              onClick={() => onDownload?.()}
              className="mt-3 inline-block rounded-xl bg-green-600 px-4 py-2.5 font-semibold text-white shadow hover:bg-green-700"
            >
              Baixar ISO traduzida{" "}
              <span className="font-normal opacity-80">
                ({formatBytes(result.size)})
              </span>
            </a>
            <p className="mt-3 text-xs text-gray-600 dark:text-gray-400">
              Não mova nem apague a ISO original até o download terminar: o
              navegador lê dela para gerar o arquivo.
            </p>
            <button
              type="button"
              onClick={reset}
              className="mt-2 text-sm text-gray-500 underline hover:text-red-600 dark:text-gray-400"
            >
              Aplicar outra combinação
            </button>
          </div>
        )}
      </Step>
    </section>
  );
}

function Step({ number, title, last = false, children }) {
  return (
    <div className={`mt-6 ${last ? "" : "border-b border-gray-200 pb-6 dark:border-gray-700"}`}>
      <h3 className="mb-3 flex items-center gap-2 text-lg font-semibold">
        <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-red-600 text-sm font-bold text-white">
          {number}
        </span>
        {title}
      </h3>
      {children}
    </div>
  );
}
