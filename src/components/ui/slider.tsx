import * as React from "react";
import { Slider as SliderPrimitive } from "radix-ui";

import { sliderThumbLabel } from "@/lib/slider-thumb-label";
import { cn } from "@/lib/utils";

function Slider({
  className,
  defaultValue,
  value,
  min = 0,
  max = 100,
  "aria-label": ariaLabel,
  ...props
}: React.ComponentProps<typeof SliderPrimitive.Root>) {
  // The name goes on each thumb, which carries role="slider". Radix leaves a Root
  // aria-label on a span with no role, so the slider would have no accessible name
  // (change `maxim-cloud-path`, Phase 6; owner decision 2026-12-22).
  const _values = React.useMemo(
    () => (Array.isArray(value) ? value : Array.isArray(defaultValue) ? defaultValue : [min, max]),
    [value, defaultValue, min, max],
  );

  return (
    <SliderPrimitive.Root
      data-slot="slider"
      defaultValue={defaultValue}
      value={value}
      min={min}
      max={max}
      className={cn(
        "relative flex w-full touch-none items-center select-none data-[disabled]:opacity-50 data-[orientation=vertical]:h-full data-[orientation=vertical]:min-h-44 data-[orientation=vertical]:w-auto data-[orientation=vertical]:flex-col",
        className,
      )}
      {...props}
    >
      <SliderPrimitive.Track
        data-slot="slider-track"
        className={cn(
          "bg-muted relative grow overflow-hidden rounded-full data-[orientation=horizontal]:h-1.5 data-[orientation=horizontal]:w-full data-[orientation=vertical]:h-full data-[orientation=vertical]:w-1.5",
        )}
      >
        <SliderPrimitive.Range
          data-slot="slider-range"
          className={cn("bg-primary absolute data-[orientation=horizontal]:h-full data-[orientation=vertical]:w-full")}
        />
      </SliderPrimitive.Track>
      {Array.from({ length: _values.length }, (_, index) => {
        // Spread only a real name: an explicit undefined would erase Radix's defaults.
        const thumbLabel = sliderThumbLabel(ariaLabel, index, _values.length);
        return (
          <SliderPrimitive.Thumb
            data-slot="slider-thumb"
            key={index}
            {...(thumbLabel === undefined ? {} : { "aria-label": thumbLabel })}
            className="border-primary ring-ring/50 block size-4 shrink-0 rounded-full border bg-white shadow-sm transition-[color,box-shadow] hover:ring-4 focus-visible:ring-4 focus-visible:outline-hidden disabled:pointer-events-none disabled:opacity-50"
          />
        );
      })}
    </SliderPrimitive.Root>
  );
}

export { Slider };
