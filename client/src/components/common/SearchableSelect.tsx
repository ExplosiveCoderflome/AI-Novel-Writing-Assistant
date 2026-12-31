import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface SearchableSelectOption {
  value: string;
  label?: string;
  keywords?: string[];
  disabled?: boolean;
}

interface SearchableSelectProps {
  id?: string;
  value?: string;
  onValueChange: (value: string) => void;
  options: SearchableSelectOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  className?: string;
  triggerClassName?: string;
  contentClassName?: string;
  allowCustomValue?: boolean;
  customValueLabel?: (value: string) => string;
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase();
}

function resolveSearchableSelectPortalContainer(root: HTMLElement) {
  return root.closest<HTMLElement>('[role="dialog"]') ?? root.ownerDocument.body;
}

function getMenuPosition(root: HTMLElement, trigger: HTMLElement) {
  const container = resolveSearchableSelectPortalContainer(root);
  const dialog = container === root.ownerDocument.body ? null : container;
  const bounds = dialog?.getBoundingClientRect();
  const rect = trigger.getBoundingClientRect();
  const top = Math.max(12, bounds?.top ?? 0);
  const bottom = Math.min(window.innerHeight - 12, bounds?.bottom ?? window.innerHeight);
  const left = Math.max(12, bounds?.left ?? 0);
  const right = Math.min(window.innerWidth - 12, bounds?.right ?? window.innerWidth);
  const above = rect.top - top - 6;
  const below = bottom - rect.bottom - 6;
  const upwards = below < 260 && above > below;
  const x = Math.max(left, Math.min(rect.left, right - Math.max(rect.width, 220)));

  // The positioned, translated Radix content clips descendants and establishes their origin.
  const local = dialog && bounds && getComputedStyle(dialog).position !== "static";
  return {
    container,
    style: {
      position: local ? "absolute" as const : "fixed" as const,
      top: (upwards ? rect.top - 6 : rect.bottom + 6)
        - (local ? bounds.top + dialog.clientTop - dialog.scrollTop : 0),
      left: x - (local ? bounds.left + dialog.clientLeft - dialog.scrollLeft : 0),
      translate: upwards ? "0 -100%" : undefined,
      minWidth: Math.min(rect.width, right - left),
      maxWidth: `min(36rem, ${right - x}px)`,
      maxHeight: Math.max(0, upwards ? above : below),
    },
  };
}

export default function SearchableSelect({
  id,
  value,
  onValueChange,
  options,
  placeholder = "请选择",
  searchPlaceholder = "搜索",
  emptyText = "没有可选项",
  disabled = false,
  className,
  triggerClassName,
  contentClassName,
  allowCustomValue = false,
  customValueLabel,
}: SearchableSelectProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [menuPosition, setMenuPosition] = useState<ReturnType<typeof getMenuPosition> | null>(null);

  const updateMenuPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger || !rootRef.current) {
      return;
    }
    setMenuPosition(getMenuPosition(rootRef.current, trigger));
  }, []);

  const selectedOption = useMemo(
    () => options.find((option) => option.value === value),
    [options, value],
  );

  const filteredOptions = useMemo(() => {
    const normalizedQuery = normalizeText(query);
    if (!normalizedQuery) {
      return options;
    }
    return options.filter((option) => {
      const haystack = [
        option.label ?? option.value,
        option.value,
        ...(option.keywords ?? []),
      ].map(normalizeText);
      return haystack.some((item) => item.includes(normalizedQuery));
    });
  }, [options, query]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    const timer = window.setTimeout(() => {
      inputRef.current?.focus({ preventScroll: true });
      inputRef.current?.select();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  useLayoutEffect(() => {
    if (!open) {
      setMenuPosition(null);
      return;
    }
    updateMenuPosition();
  }, [open, updateMenuPosition]);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    const handleReposition = (event: Event) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      updateMenuPosition();
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [open, updateMenuPosition]);

  const trimmedQuery = query.trim();
  const hasExactMatch = useMemo(
    () => Boolean(trimmedQuery) && options.some((option) => option.value === trimmedQuery),
    [options, trimmedQuery],
  );
  const canUseCustomValue = allowCustomValue && Boolean(trimmedQuery) && !hasExactMatch;

  const displayLabel = selectedOption?.label ?? selectedOption?.value ?? value ?? "";

  const menuContent = open && menuPosition ? (
    <div
      ref={menuRef}
      data-state="open"
      style={menuPosition.style}
      className={cn(
        "app-popover-content pointer-events-auto z-[60] flex flex-col overflow-hidden rounded-xl border border-border/80 bg-popover/95 text-popover-foreground shadow-xl backdrop-blur-sm",
        contentClassName,
      )}
    >
      <div className="shrink-0 border-b border-border/70 p-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={inputRef}
            value={query}
            placeholder={searchPlaceholder}
            className="h-9 rounded-lg border-border/70 bg-background/80 pl-8"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === "Enter") {
                const firstAvailable = filteredOptions.find((option) => !option.disabled);
                if (firstAvailable) {
                  onValueChange(firstAvailable.value);
                  setOpen(false);
                } else if (canUseCustomValue) {
                  onValueChange(trimmedQuery);
                  setOpen(false);
                }
              }
            }}
          />
        </div>
      </div>

      <div className="min-h-0 max-h-64 overflow-y-auto overscroll-contain p-1.5">
        {canUseCustomValue ? (
          <button
            type="button"
            className="mb-1 flex w-full items-start gap-2 rounded-lg bg-muted/50 px-3 py-2 text-left text-sm text-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground"
            onClick={() => {
              onValueChange(trimmedQuery);
              setOpen(false);
            }}
          >
            <span className="min-w-0 flex-1 whitespace-normal break-words text-left leading-5 [overflow-wrap:anywhere]">
              {customValueLabel ? customValueLabel(trimmedQuery) : trimmedQuery}
            </span>
          </button>
        ) : null}
        {filteredOptions.length > 0 ? (
          filteredOptions.map((option) => {
            const isSelected = option.value === value;
            return (
              <button
                key={option.value}
                type="button"
                disabled={option.disabled}
                title={option.label ?? option.value}
                className={cn(
                  "flex w-full items-start gap-2 rounded-lg px-3 py-2 text-left text-sm outline-none transition-colors",
                  option.disabled
                    ? "cursor-not-allowed opacity-50"
                    : "hover:bg-accent hover:text-accent-foreground",
                  isSelected && "bg-accent text-accent-foreground",
                )}
                onClick={() => {
                  if (option.disabled) {
                    return;
                  }
                  onValueChange(option.value);
                  setOpen(false);
                }}
              >
                <span className="min-w-0 flex-1 whitespace-normal break-words text-left leading-5 [overflow-wrap:anywhere]">
                  {option.label ?? option.value}
                </span>
                {isSelected ? <Check className="mt-0.5 h-4 w-4 shrink-0" /> : null}
              </button>
            );
          })
        ) : !canUseCustomValue ? (
          <div className="px-3 py-4 text-sm text-muted-foreground">{emptyText}</div>
        ) : null}
      </div>
    </div>
  ) : null;

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <button
        id={id}
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="listbox"
        title={displayLabel || undefined}
        className={cn(
          "group flex h-10 w-full items-center justify-between gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background transition-colors duration-150 placeholder:text-muted-foreground hover:border-foreground/25 focus:outline-none focus:ring-2 focus:ring-ring/60 focus:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50",
          triggerClassName,
        )}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className={cn("min-w-0 flex-1 truncate text-left", !displayLabel && "text-muted-foreground")}>
          {displayLabel || placeholder}
        </span>
        <ChevronDown className={cn(
          "h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-150",
          open && "rotate-180",
        )}
        />
      </button>

      {menuContent && menuPosition ? createPortal(menuContent, menuPosition.container) : null}
    </div>
  );
}
