import Image, { type StaticImageData } from 'next/image'
import { cn } from '@/lib/utils'
import rotateLeft from '@/public/iconfont/anticlockwise-2-line.svg'
import autoArrange from '@/public/iconfont/auto-arrange.svg'
import backgroundColor from '@/public/iconfont/background-color.svg'
import canvasGrid from '@/public/iconfont/canvas-grid.svg'
import rotateRight from '@/public/iconfont/clockwise-2-line.svg'
import copy from '@/public/iconfont/copy.svg'
import cut from '@/public/iconfont/cut.svg'
import decreaseFont from '@/public/iconfont/decrease-font-size.svg'
import flipHorizontal from '@/public/iconfont/flip-horizontal.svg'
import flipVertical from '@/public/iconfont/flip-vertical.svg'
import font from '@/public/iconfont/font.svg'
import format from '@/public/iconfont/format-painter.svg'
import increaseFont from '@/public/iconfont/increase-font-size.svg'
import image from '@/public/iconfont/insert-image.svg'
import library from '@/public/iconfont/library.svg'
import lineColor from '@/public/iconfont/line-color.svg'
import lineStyle from '@/public/iconfont/line-style.svg'
import modelFont from '@/public/iconfont/model-font.svg'
import moduleName from '@/public/iconfont/module-name.svg'
import openSubsystem from '@/public/iconfont/open-subsystem.svg'
import paste from '@/public/iconfont/paste.svg'
import preview from '@/public/iconfont/preview.svg'

type MenuIconProps = {
  size?: number
  className?: string
}

function createMenuIcon(src: StaticImageData) {
  return function MenuIcon({ size = 14, className }: MenuIconProps) {
    return (
      <Image
        src={src}
        alt=""
        width={size}
        height={size}
        className={cn('link-context-menu-icon shrink-0', className)}
        loading="eager"
        unoptimized
      />
    )
  }
}

export const AutoArrangeIcon = createMenuIcon(autoArrange)
const BackgroundColorGlyph = createMenuIcon(backgroundColor)
const LineColorGlyph = createMenuIcon(lineColor)

function ColorStrip({
  color,
  className,
}: {
  color: string
  className: string
}) {
  return (
    <span
      className={cn(
        'absolute h-[15%] rounded-[1px] inset-ring-1 inset-ring-black/20 forced-color-adjust-none',
        className,
        color === 'transparent' && 'link-context-transparent-swatch',
      )}
      style={color === 'transparent' ? undefined : { background: color }}
    />
  )
}

export function BackgroundColorIcon({
  size = 14,
  color,
  className,
}: MenuIconProps & { color: string }) {
  return (
    <span
      className={cn(
        'link-context-menu-icon relative inline-flex shrink-0',
        className,
      )}
      aria-hidden
    >
      <BackgroundColorGlyph size={size} />
      <ColorStrip color={color} className="inset-x-[11%] bottom-[7%]" />
    </span>
  )
}

export function LineColorIcon({
  size = 14,
  color,
  className,
}: MenuIconProps & { color: string }) {
  return (
    <span
      className={cn(
        'link-context-menu-icon relative inline-flex shrink-0',
        className,
      )}
      aria-hidden
    >
      <LineColorGlyph size={size} />
      <ColorStrip color={color} className="bottom-[35%] left-[13%] w-[26%]" />
      <ColorStrip color={color} className="inset-x-[13%] bottom-[14%]" />
    </span>
  )
}

export const CanvasGridIcon = createMenuIcon(canvasGrid)
export const CopyIcon = createMenuIcon(copy)
export const CutIcon = createMenuIcon(cut)
export const DecreaseFontIcon = createMenuIcon(decreaseFont)
export const FlipHorizontalIcon = createMenuIcon(flipHorizontal)
export const FlipVerticalIcon = createMenuIcon(flipVertical)
export const FontIcon = createMenuIcon(font)
export const FormatIcon = createMenuIcon(format)
export const ImageIcon = createMenuIcon(image)
export const IncreaseFontIcon = createMenuIcon(increaseFont)
export const LibraryIcon = createMenuIcon(library)
export const LineStyleIcon = createMenuIcon(lineStyle)
export const ModelFontIcon = createMenuIcon(modelFont)
export const ModuleNameIcon = createMenuIcon(moduleName)
export const OpenSubsystemIcon = createMenuIcon(openSubsystem)
export const PasteIcon = createMenuIcon(paste)
export const PreviewIcon = createMenuIcon(preview)
export const RotateLeftIcon = createMenuIcon(rotateLeft)
export const RotateRightIcon = createMenuIcon(rotateRight)
