"use client";

import * as React from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react";

import { UI_CONFIG } from "@/config/ui-config";
import { cn } from "@/utils/tailwind";
import { useAppLocale } from "@/localization/use-app-locale";
import { useTranslation } from "react-i18next";

const SELECT_CLEAR_VALUE = "__opticai_select_clear__";

const SelectClearContext = React.createContext<{
  value?: string;
  disabled?: boolean;
  clearable?: boolean;
}>({});

function Select({
  value,
  defaultValue,
  onValueChange,
  onOpenChange,
  disabled,
  clearable = true,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Root> & {
  clearable?: boolean;
}) {
  const [uncontrolledValue, setUncontrolledValue] = React.useState(
    defaultValue || "",
  );
  const currentValue = value ?? uncontrolledValue;

  const handleValueChange = React.useCallback(
    (nextValue: string) => {
      const normalizedValue = nextValue === SELECT_CLEAR_VALUE ? "" : nextValue;

      if (value === undefined) {
        setUncontrolledValue(normalizedValue);
      }

      onValueChange?.(normalizedValue);
    },
    [onValueChange, value],
  );

  return (
    <SelectClearContext.Provider
      value={{ value: currentValue, disabled, clearable }}
    >
      <SelectPrimitive.Root
        data-slot="select"
        value={currentValue}
        disabled={disabled}
        onValueChange={handleValueChange}
        onOpenChange={onOpenChange}
        {...props}
      />
    </SelectClearContext.Provider>
  );
}

function SelectGroup({
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Group>) {
  return <SelectPrimitive.Group data-slot="select-group" {...props} />;
}

function SelectValue({
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Value>) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />;
}

function SelectTrigger({
  className,
  size = "default",
  children,
  noBorder = true,
  hideIcon = false,
  centered = false,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Trigger> & {
  size?: "sm" | "default" | "xs";
  hideIcon?: boolean;
  noBorder?: boolean;
  centered?: boolean;
}) {
  const { direction } = useAppLocale();
  if (props.disabled && UI_CONFIG.noBorderOnDisabled) {
    noBorder = true;
  }
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      dir={direction}
      className={cn(
        `${props.disabled ? "!bg-accent/50 dark:!bg-accent/50" : "bg-field dark:bg-field"}`,
        "data-[placeholder]:text-muted-foreground [&_svg:not([class*='text-'])]:text-muted-foreground aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 relative m-0 flex w-full items-center gap-2 rounded-md py-2 text-sm whitespace-nowrap transition-[color] outline-none disabled:cursor-default disabled:opacity-100 data-[size=default]:h-9 data-[size=sm]:h-8 *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-2 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        centered ? "justify-center pr-2 pl-5" : "justify-between px-3",
        centered && "*:data-[slot=select-value]:justify-center",
        noBorder
          ? "border border-transparent aria-invalid:border-destructive focus-visible:border-ring data-[state=open]:border-ring"
          : "border-input aria-invalid:border-destructive data-[state=open]:border-ring focus:border-ring border ring-0 outline-none focus:outline-none",
        className,
      )}
      {...props}
    >
      {children}
      {!hideIcon && (
        <SelectPrimitive.Icon asChild>
          <ChevronDownIcon
            className={cn(
              "size-3 opacity-50",
              centered ? "absolute top-1/2 left-1 -translate-y-1/2" : "",
            )}
          />
        </SelectPrimitive.Icon>
      )}
    </SelectPrimitive.Trigger>
  );
}

function SelectContent({
  className,
  children,
  position = "popper",
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Content>) {
  const { direction } = useAppLocale();
  const { t } = useTranslation();
  const { value, disabled, clearable } = React.useContext(SelectClearContext);
  const showClearOption = clearable && value && !disabled;

  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        dir={direction}
        data-slot="select-content"
        className={cn(
          "bg-popover gap text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 relative z-50 max-h-[min(24rem,var(--radix-select-content-available-height,24rem))] min-w-[8rem] origin-(--radix-select-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-md border shadow-floating",
          position === "popper" &&
            "data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1",
          className,
        )}
        position={position}
        {...props}
      >
        <SelectScrollUpButton />
        <SelectPrimitive.Viewport
          className={cn(
            "p-1",
            position === "popper" &&
              "h-[var(--radix-select-trigger-height)] w-full min-w-[var(--radix-select-trigger-width)] scroll-my-1",
          )}
        >
          {showClearOption && (
            <>
              <SelectPrimitive.Item
                value={SELECT_CLEAR_VALUE}
                className={cn(
                  "focus:bg-accent focus:text-accent-foreground text-muted-foreground relative flex w-full cursor-default items-center rounded-sm py-1.5 pr-2 pl-2 text-sm outline-hidden select-none",
                  "mb-1",
                )}
              >
                <SelectPrimitive.ItemText>
                  {t("clear")}
                </SelectPrimitive.ItemText>
              </SelectPrimitive.Item>
              <SelectSeparator className="mt-0 mb-1" />
            </>
          )}
          {children}
        </SelectPrimitive.Viewport>
        <SelectScrollDownButton />
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

function SelectLabel({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Label>) {
  return (
    <SelectPrimitive.Label
      data-slot="select-label"
      className={cn("text-muted-foreground px-2 py-1.5 text-xs", className)}
      {...props}
    />
  );
}

function SelectItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        "focus:bg-accent focus:text-accent-foreground [&_svg:not([class*='text-'])]:text-muted-foreground [&:has([data-slot='select-item-indicator'])]:bg-primary [&:has([data-slot='select-item-indicator'])]:text-primary-foreground relative mt-1 flex w-full cursor-default items-center gap-2 rounded-sm py-1.5 pr-2 pl-2 text-sm outline-hidden select-none first:mt-0 data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2",
        className,
      )}
      {...props}
    >
      <SelectPrimitive.ItemIndicator
        data-slot="select-item-indicator"
        className="hidden"
      >
        <CheckIcon className="size-4" />
      </SelectPrimitive.ItemIndicator>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
}

function SelectSeparator({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Separator>) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn("bg-border pointer-events-none -mx-1 my-1 h-px", className)}
      {...props}
    />
  );
}

function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpButton>) {
  return (
    <SelectPrimitive.ScrollUpButton
      data-slot="select-scroll-up-button"
      className={cn(
        "flex cursor-default items-center justify-center py-1",
        className,
      )}
      {...props}
    >
      <ChevronUpIcon className="size-4" />
    </SelectPrimitive.ScrollUpButton>
  );
}

function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownButton>) {
  return (
    <SelectPrimitive.ScrollDownButton
      data-slot="select-scroll-down-button"
      className={cn(
        "flex cursor-default items-center justify-center py-1",
        className,
      )}
      {...props}
    >
      <ChevronDownIcon className="size-4" />
    </SelectPrimitive.ScrollDownButton>
  );
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
};
