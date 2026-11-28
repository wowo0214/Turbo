import { z } from 'zod'
import { FONT_SIZE_OPTIONS } from '@/assets/constant'

export const labelFontSchema = z.object({
  fontFamily: z.string().trim().min(1).max(512),
  fontSize: z
    .number()
    .positive()
    .max(Math.max(...FONT_SIZE_OPTIONS)),
  fontWeight: z.enum(['normal', 'bold']),
  fontStyle: z.enum(['normal', 'italic']),
})

export const fontDefaultsSchema = z.partialRecord(
  z.enum(['node', 'edge', 'annotation']),
  labelFontSchema.partial(),
)

export const linkThemeSchema = z.object({
  canvasFonts: fontDefaultsSchema,
  moduleLabelGap: z.number().int().min(0).max(20),
  moduleLabelSize: z.literal(FONT_SIZE_OPTIONS),
})

export type LabelFont = z.infer<typeof labelFontSchema>
export type CanvasFontDefaults = z.infer<typeof fontDefaultsSchema>
export type LinkTheme = z.infer<typeof linkThemeSchema>
