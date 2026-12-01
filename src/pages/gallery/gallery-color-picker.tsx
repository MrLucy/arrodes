import "./gallery-color-picker.css";

import { Check } from "lucide-react";
import { type CSSProperties, type ReactNode, useId } from "react";

import { defaultGalleryColor } from "./library";

const paletteRings = [
  {
    radius: 31,
    colors: [
      ["栗棕", "#683a2e"],
      ["珊瑚橙", "#fa6845"],
      ["琥珀黄", "#f7b627"],
      ["青柠绿", "#b9d83a"],
      ["鲜绿色", "#33c846"],
      ["翡翠绿", "#10b98d"],
      ["湖蓝色", "#1999b4"],
      ["蓝色", defaultGalleryColor],
      ["靛紫色", "#6251cc"],
      ["紫色", "#a248c6"],
      ["玫红色", "#db479a"],
      ["珊瑚红", "#f74863"],
    ],
  },
  {
    radius: 18,
    colors: [
      ["银灰色", "#c8d2d5"],
      ["奶油黄", "#f5eca9"],
      ["薄荷绿", "#bce6c8"],
      ["雾蓝色", "#b2cedc"],
      ["薰衣草紫", "#c5bce9"],
      ["樱花粉", "#f4bedc"],
    ],
  },
  {
    radius: 0,
    colors: [["珍珠白", "#f6f7f9"]],
  },
];

const swatches = paletteRings.flatMap(({ radius, colors }, ringIndex) =>
  colors.map(([label, value], colorIndex) => {
    const angle = (colorIndex / colors.length) * Math.PI * 2 - Math.PI / 2;
    return {
      label,
      value,
      style: {
        "--swatch-color": value,
        "--swatch-layer": ringIndex + 1,
        left: `${50 + Math.cos(angle) * radius}%`,
        top: `${50 + Math.sin(angle) * radius}%`,
      } as CSSProperties,
    };
  }),
);

type GalleryColorPickerProps = {
  color: string;
  disabled: boolean;
  label: string;
  onColorChange: (color: string) => void;
  preview: ReactNode;
};

export function GalleryColorPicker({
  color,
  disabled,
  label,
  onColorChange,
  preview,
}: GalleryColorPickerProps) {
  const id = useId();

  return (
    <div className="mt-4">
      <p className="mb-2 text-sm" id={id}>
        {label}
      </p>
      <div className="flex items-center justify-center gap-4 sm:gap-7">
        <div
          aria-disabled={disabled}
          aria-labelledby={id}
          className="gallery-color-wheel"
          role="radiogroup"
        >
          {swatches.map(({ label, value, style }) => (
            <label
              className="gallery-color-swatch"
              key={value}
              style={style}
              title={label}
            >
              <input
                aria-label={label}
                checked={color === value}
                disabled={disabled}
                name={id}
                onChange={() => onColorChange(value)}
                type="radio"
                value={value}
              />
              {color === value && (
                <span className="gallery-color-swatch-indicator">
                  <Check aria-hidden="true" className="size-2.5 stroke-3" />
                </span>
              )}
            </label>
          ))}
        </div>
        <div className="flex min-w-19 flex-col items-center gap-2 text-xs text-muted-foreground">
          {preview}
          <span>{swatches.find(({ value }) => value === color)?.label}</span>
        </div>
      </div>
    </div>
  );
}
