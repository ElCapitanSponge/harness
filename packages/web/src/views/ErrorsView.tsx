import { ArrowLeft, Check, Copy, MessageSquare, X } from "lucide-react";
import { Fragment, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Button } from "@/components/ui/button";
import { Badge, Select } from "@/components/ui/fields";
import { copyText } from "@/lib/clipboard";
import { ERROR_RANGES, errorMarkdown, type ErrorRange } from "@/lib/errorlog";
import { sentTime } from "@/lib/format";
import { useErrors } from "@/lib/queries";
import type { ErrorRecord, ErrorSource } from "@/lib/types";
import { cn } from "@/lib/utils";

const SOURCES: { value: ErrorSource; label: string }[] = [
  { value: "session", label: "Conversation" },
  { value: "routing", label: "Routing" },
  { value: "device", label: "Device" },
  { value: "gateway", label: "Gateway" },
];

const labelOf = (source: ErrorSource): string => {
  return SOURCES.find((s) => {
    return s.value === source;
  })?.label ?? source;
};

// A failed turn or request is an error; trouble getting ready or reaching a device is a warning.
const SourceBadge = ({ source }: { source: ErrorSource }) => {
  return <Badge tone={source === "routing" || source === "device" ? "warning" : "danger"}>{labelOf(source)}</Badge>;
};

const When = ({ at }: { at: number }) => {
  const t = sentTime(at);
  return t ? <time dateTime={t.iso} title={t.full}>{t.text}</time> : <span>unknown time</span>;
};

const CopyMarkdown = ({ error }: { error: ErrorRecord }) => {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <Button variant="secondary" size="sm" onClick={() => {
      void copyText(errorMarkdown(error)).then((ok) => {
        setState(ok ? "copied" : "failed");
        setTimeout(() => {
          setState("idle");
        }, 1500);
      });
    }}
    >
      {state === "copied" ? <Check /> : <Copy />}
      {state === "copied" ? "Copied" : state === "failed" ? "Could not copy" : "Copy as markdown"}
    </Button>
  );
};

const Detail = ({ error, onBack }: { error: ErrorRecord; onBack: () => void }) => {
  const facts: [string, string | undefined][] = [
    ["Device", error.device],
    ["Model", error.model],
    ["Tool", error.tool],
    ["Conversation", error.conversationId],
  ];
  return (
    <section className="grid content-start gap-3 rounded-xl border bg-card p-4 shadow-card" aria-label="Error detail">
      <div>
        <Button variant="subtle" size="sm" className="-ml-2 mb-1 md:hidden" onClick={onBack}>
          <ArrowLeft /> Back to the list
        </Button>
        <div className="flex flex-wrap items-center gap-2">
          <SourceBadge source={error.source} />
          <span className="text-[13px] text-muted-foreground"><When at={error.time} /></span>
        </div>
      </div>
      <p className="whitespace-pre-wrap font-semibold [overflow-wrap:anywhere]">{error.message}</p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[13px]">
        {facts.map(([label, value]) => {
          return value
            ? (
                <Fragment key={label}>
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="[overflow-wrap:anywhere]">{value}</dd>
                </Fragment>
              )
            : null;
        })}
      </dl>
      {error.detail
        ? (
            <div>
              <h2 className="mb-1 text-[13px] font-semibold">Detail</h2>
              <pre className="max-h-80 overflow-auto rounded-lg border bg-muted p-2 font-mono text-xs" tabIndex={0}>{JSON.stringify(error.detail, null, 2)}</pre>
            </div>
          )
        : null}
      <div className="flex flex-wrap gap-2">
        <CopyMarkdown error={error} />
        {error.conversationId
          ? (
              <>
                <Button asChild variant="secondary" size="sm">
                  <Link to={`/c/${error.conversationId}`}><MessageSquare /> Open the conversation</Link>
                </Button>
                <Button asChild variant="subtle" size="sm">
                  <Link to={`/manage/errors?conversation=${error.conversationId}`}>Only this conversation</Link>
                </Button>
              </>
            )
          : null}
      </div>
    </section>
  );
};

// What went wrong in conversations and requests, newest first. A list on the left and the one you open on the right; on a phone, the one
// you open replaces the list. Keys and tokens were removed before anything was stored.
export const ErrorsView = () => {
  const [params, setParams] = useSearchParams();
  const conversation = params.get("conversation") ?? undefined;
  const [source, setSource] = useState<ErrorSource | "">("");
  const [device, setDevice] = useState("");
  const [range, setRange] = useState<ErrorRange>("all");
  const [selectedId, setSelectedId] = useState<number | undefined>();
  const errors = useErrors({ source: source || undefined, device: device || undefined, conversation, range });
  const rows = errors.data?.pages.flatMap((page) => {
    return page.errors;
  }) ?? [];
  const selected = rows.find((row) => {
    return row.id === selectedId;
  });
  // The devices that appear in what is loaded, and the one chosen, so the choice never vanishes from the list.
  const devices = [...new Set([...rows.map((row) => {
    return row.device;
  }), device].filter((name): name is string => {
    return name !== undefined && name !== "";
  }))];

  return (
    <div className="flex-1 overflow-y-auto overflow-x-hidden">
      <div className="mx-auto grid max-w-5xl grid-cols-[minmax(0,1fr)] gap-4 px-4 py-6">
        <div className={cn(selected && "max-md:hidden")}>
          <h1 className="text-xl font-semibold">Errors</h1>
          <p className="text-muted-foreground">What went wrong in conversations and requests. The newest are first; the last 30 days or 5,000 are kept.</p>
        </div>

        <div className={cn("flex flex-wrap items-center gap-2", selected && "max-md:hidden")}>
          <Select aria-label="Source" className="w-auto" value={source} onChange={(ev) => {
            setSource(SOURCES.find((s) => {
              return s.value === ev.target.value;
            })?.value ?? "");
          }}
          >
            <option value="">Any source</option>
            {SOURCES.map((s) => {
              return <option key={s.value} value={s.value}>{s.label}</option>;
            })}
          </Select>
          <Select aria-label="Device" className="w-auto" value={device} onChange={(ev) => {
            setDevice(ev.target.value);
          }}
          >
            <option value="">Any device</option>
            {devices.map((name) => {
              return <option key={name} value={name}>{name}</option>;
            })}
          </Select>
          <Select aria-label="Time" className="w-auto" value={range} onChange={(ev) => {
            setRange(ERROR_RANGES.find((r) => {
              return r.value === ev.target.value;
            })?.value ?? "all");
          }}
          >
            {ERROR_RANGES.map((r) => {
              return <option key={r.value} value={r.value}>{r.label}</option>;
            })}
          </Select>
          {conversation
            ? (
                <Button variant="secondary" size="sm" aria-label="Show every conversation" onClick={() => {
                  setParams({});
                }}
                >
                  One conversation <X />
                </Button>
              )
            : null}
        </div>

        {errors.isPending ? <p className="text-muted-foreground">Loading...</p> : null}
        {errors.error ? <p className="text-destructive" role="alert">{errors.error.message}</p> : null}
        {errors.data && rows.length === 0 ? <p className="text-muted-foreground">No errors recorded.</p> : null}

        {rows.length > 0
          ? (
              <div className="grid items-start gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                <div className={cn("grid gap-2", selected && "max-md:hidden")}>
                  <ul className="grid divide-y rounded-xl border bg-card shadow-card" aria-label="Errors">
                    {rows.map((row) => {
                      return (
                        <li key={row.id}>
                          <button
                            type="button"
                            aria-current={row.id === selectedId ? "true" : undefined}
                            className={cn("grid w-full gap-0.5 px-3 py-2 text-left pointer-coarse:min-h-11 hover:bg-muted active:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring", row.id === selectedId && "bg-accent text-accent-foreground")}
                            onClick={() => {
                              setSelectedId(row.id);
                            }}
                          >
                            <span className="flex items-center gap-2 text-[13px]">
                              <SourceBadge source={row.source} />
                              <span className="text-muted-foreground"><When at={row.time} /></span>
                            </span>
                            <span className="truncate text-muted-foreground">{row.message}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  {errors.hasNextPage
                    ? (
                        <Button variant="secondary" disabled={errors.isFetchingNextPage} onClick={() => {
                          void errors.fetchNextPage();
                        }}
                        >
                          {errors.isFetchingNextPage ? "Loading..." : "Show older"}
                        </Button>
                      )
                    : null}
                </div>
                {selected
                  ? (
                      <Detail error={selected} onBack={() => {
                        setSelectedId(undefined);
                      }}
                      />
                    )
                  : <p className="text-muted-foreground max-md:hidden">Choose an error to read it.</p>}
              </div>
            )
          : null}
      </div>
    </div>
  );
};
