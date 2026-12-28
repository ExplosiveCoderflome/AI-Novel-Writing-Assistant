import * as React from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";

export type SelectSize = "sm" | "md" | "lg";

export interface SelectOptionItem {
  value: string;
  label: React.ReactNode;
  disabled?: boolean;
}

const EMPTY_SELECT_SENTINEL = "__ui_select_empty__";

/**
 * Radix Select forbids empty-string item values. Map `""` to a sentinel only when an empty
 * option exists; otherwise keep `""` so the root stays controlled and shows its placeholder.
 */
function encodeSelectValue(value: string | undefined, hasEmptyOption: boolean): string | undefined {
  return value === "" && hasEmptyOption ? EMPTY_SELECT_SENTINEL : value;
}

function decodeSelectValue(value: string): string {
  return value === EMPTY_SELECT_SENTINEL ? "" : value;
}

function nodeTreeHasEmptySelectValue(node: React.ReactNode): boolean {
  return React.Children.toArray(node).some((child) => {
    if (!React.isValidElement<{ value?: unknown; children?: React.ReactNode }>(child)) return false;
    if (child.type === SelectItem) return child.props.value === "";
    return child.props.children != null && nodeTreeHasEmptySelectValue(child.props.children);
  });
}

const SelectSizeContext = React.createContext<SelectSize>("md");

const TRIGGER_SIZE_CLASSES: Record<SelectSize, string> = {
  sm: "h-8 px-2.5 py-1 text-xs",
  md: "h-9 px-3 py-1.5 text-sm",
  lg: "h-10 px-3 py-2 text-sm",
};

const ITEM_SIZE_CLASSES: Record<SelectSize, string> = {
  sm: "py-1.5 pl-7 pr-2.5 text-xs",
  md: "py-1.5 pl-8 pr-3 text-sm",
  lg: "py-2 pl-8 pr-3 text-sm",
};

export interface SelectProps
  extends Omit<React.ComponentPropsWithoutRef<typeof SelectPrimitive.Root>, "value" | "defaultValue" | "onValueChange"> {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  size?: SelectSize;
  /** Concise single-line usage: pass options directly without manually composing Trigger/Content/Item. */
  options?: readonly SelectOptionItem[];
  placeholder?: React.ReactNode;
  id?: string;
  className?: string;
  contentClassName?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
}

function Select({
  value,
  defaultValue,
  onValueChange,
  size = "md",
  options,
  placeholder,
  id,
  className,
  contentClassName,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  children,
  ...props
}: SelectProps) {
  const hasEmptyOption = options !== undefined && children === undefined
    ? options.some((option) => option.value === "")
    : nodeTreeHasEmptySelectValue(children);
  const encodedValue = encodeSelectValue(value, hasEmptyOption);
  const encodedDefaultValue = encodeSelectValue(defaultValue, hasEmptyOption);
  const handleValueChange = React.useCallback(
    (next: string) => {
      onValueChange?.(decodeSelectValue(next));
    },
    [onValueChange],
  );

  return (
    <SelectSizeContext.Provider value={size}>
      <SelectPrimitive.Root
        {...props}
        value={encodedValue}
        defaultValue={encodedDefaultValue}
        onValueChange={onValueChange ? handleValueChange : undefined}
      >
        {options !== undefined && children === undefined ? (
          <>
            <SelectTrigger
              id={id}
              size={size}
              aria-label={ariaLabel}
              aria-labelledby={ariaLabelledBy}
              data-select-value={value ?? ""}
              className={className}
            >
              <SelectValue placeholder={placeholder} />
            </SelectTrigger>
            <SelectContent className={contentClassName}>
              {options.map((option) => (
                <SelectItem
                  key={option.value === "" ? EMPTY_SELECT_SENTINEL : option.value}
                  value={option.value}
                  disabled={option.disabled}
                  title={typeof option.label === "string" ? option.label : undefined}
                >
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </>
        ) : (
          children
        )}
      </SelectPrimitive.Root>
    </SelectSizeContext.Provider>
  );
}

const SelectGroup = SelectPrimitive.Group;
const SelectValue = SelectPrimitive.Value;

export interface SelectTriggerProps
  extends React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger> {
  size?: SelectSize;
}

const SelectTrigger = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Trigger>,
  SelectTriggerProps
>(({ className, children, size, ...props }, ref) => {
  const inheritedSize = React.useContext(SelectSizeContext);
  const resolvedSize = size ?? inheritedSize;
  return (
    <SelectPrimitive.Trigger
      ref={ref}
      className={cn(
        "group flex min-w-0 w-full items-center justify-between gap-2 overflow-hidden rounded-md border border-input bg-background text-foreground ring-offset-background transition-colors duration-150 data-[placeholder]:text-muted-foreground hover:border-foreground/25 focus:outline-none focus:ring-2 focus:ring-ring/60 focus:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 [&>span]:min-w-0 [&>span]:truncate",
        TRIGGER_SIZE_CLASSES[resolvedSize],
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDown
          className={cn(
            "shrink-0 text-muted-foreground transition-transform duration-150 group-data-[state=open]:rotate-180",
            resolvedSize === "sm" ? "h-3.5 w-3.5" : "h-4 w-4",
          )}
        />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
});
SelectTrigger.displayName = SelectPrimitive.Trigger.displayName;

const SelectScrollUpButton = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.ScrollUpButton>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.ScrollUpButton>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.ScrollUpButton
    ref={ref}
    className={cn("flex cursor-default items-center justify-center py-1", className)}
    {...props}
  >
    <ChevronUp className="h-4 w-4" />
  </SelectPrimitive.ScrollUpButton>
));
SelectScrollUpButton.displayName = SelectPrimitive.ScrollUpButton.displayName;

const SelectScrollDownButton = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.ScrollDownButton>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.ScrollDownButton>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.ScrollDownButton
    ref={ref}
    className={cn("flex cursor-default items-center justify-center py-1", className)}
    {...props}
  >
    <ChevronDown className="h-4 w-4" />
  </SelectPrimitive.ScrollDownButton>
));
SelectScrollDownButton.displayName = SelectPrimitive.ScrollDownButton.displayName;

const SelectContent = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content>
>(({ className, children, position = "popper", sideOffset = 4, ...props }, ref) => (
  <SelectPrimitive.Portal>
    <SelectPrimitive.Content
      ref={ref}
      position={position}
      sideOffset={sideOffset}
      className={cn(
        "app-popover-content relative z-[80] max-h-96 overflow-hidden rounded-lg border border-border/80 bg-popover text-popover-foreground shadow-lg shadow-black/[0.06] dark:shadow-black/30",
        position === "popper"
          ? "w-[var(--radix-select-trigger-width)] min-w-[max(10rem,var(--radix-select-trigger-width))] max-w-[calc(100vw-2rem)]"
          : "min-w-[10rem] max-w-[calc(100vw-2rem)]",
        className,
      )}
      {...props}
    >
      <SelectScrollUpButton />
      <SelectPrimitive.Viewport
        className={cn(
          "p-1",
          position === "popper" && "w-full",
        )}
      >
        {children}
      </SelectPrimitive.Viewport>
      <SelectScrollDownButton />
    </SelectPrimitive.Content>
  </SelectPrimitive.Portal>
));
SelectContent.displayName = SelectPrimitive.Content.displayName;

const SelectLabel = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Label>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Label>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.Label ref={ref} className={cn("py-1.5 pl-8 pr-2 text-xs font-semibold text-muted-foreground", className)} {...props} />
));
SelectLabel.displayName = SelectPrimitive.Label.displayName;

const SelectItem = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item>
>(({ className, children, value, ...props }, ref) => {
  const inheritedSize = React.useContext(SelectSizeContext);
  return (
    <SelectPrimitive.Item
      ref={ref}
      value={value === "" ? EMPTY_SELECT_SENTINEL : value}
      className={cn(
        "relative flex min-w-0 w-full cursor-default select-none items-center rounded-md outline-none transition-colors focus:bg-accent focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&>span:last-child]:block [&>span:last-child]:min-w-0 [&>span:last-child]:truncate",
        ITEM_SIZE_CLASSES[inheritedSize],
        className,
      )}
      {...props}
    >
      <span
        className={cn(
          "absolute flex items-center justify-center",
          inheritedSize === "sm" ? "left-2 h-3.5 w-3.5" : "left-2.5 h-3.5 w-3.5",
        )}
      >
        <SelectPrimitive.ItemIndicator>
          <Check className={inheritedSize === "sm" ? "h-3.5 w-3.5" : "h-4 w-4"} />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
});
SelectItem.displayName = SelectPrimitive.Item.displayName;

const SelectSeparator = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Separator>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.Separator ref={ref} className={cn("-mx-1 my-1 h-px bg-muted", className)} {...props} />
));
SelectSeparator.displayName = SelectPrimitive.Separator.displayName;

export {
  EMPTY_SELECT_SENTINEL,
  Select,
  SelectGroup,
  SelectValue,
  SelectTrigger,
  SelectContent,
  SelectLabel,
  SelectItem,
  SelectSeparator,
  SelectScrollUpButton,
  SelectScrollDownButton,
};
