import { Form, Modal, Select, Tabs, theme } from 'antd'
import { useId, useState } from 'react'
import { FONT_SIZE_OPTIONS } from '@/assets/constant'
import type { CanvasFonts, LabelFont } from '@/lib/interaction/cell-format'

const fontFamilies = [
  { label: '跟随界面', value: 'inherit' },
  {
    label: '微软雅黑 Microsoft YaHei',
    value: '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif',
  },
  {
    label: '苹方 PingFang SC',
    value: '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif',
  },
  {
    label: '宋体 SimSun',
    value: 'SimSun, "Songti SC", "Noto Serif CJK SC", serif',
  },
  {
    label: '黑体 SimHei',
    value: 'SimHei, "Heiti SC", "Noto Sans CJK SC", sans-serif',
  },
  { label: '楷体 KaiTi', value: 'KaiTi, STKaiti, "Noto Serif CJK SC", serif' },
  { label: 'Arial', value: 'Arial, Helvetica, sans-serif' },
  { label: 'Times New Roman', value: '"Times New Roman", Times, serif' },
  { label: 'Georgia', value: 'Georgia, serif' },
  { label: 'Verdana', value: 'Verdana, Geneva, sans-serif' },
  { label: '等宽字体', value: 'monospace' },
  { label: 'Consolas', value: 'Consolas, Menlo, monospace' },
  { label: 'Courier New', value: '"Courier New", Courier, monospace' },
]

const fontStyles = {
  'normal-normal': {
    label: '常规',
    fontWeight: 'normal',
    fontStyle: 'normal',
  },
  'bold-normal': { label: '粗体', fontWeight: 'bold', fontStyle: 'normal' },
  'normal-italic': { label: '斜体', fontWeight: 'normal', fontStyle: 'italic' },
  'bold-italic': { label: '粗斜体', fontWeight: 'bold', fontStyle: 'italic' },
} as const
const styleOptions = Object.entries(fontStyles).map(([value, { label }]) => ({
  value,
  label,
}))

const fontTargets = [
  { key: 'node', label: '模块名称' },
  { key: 'edge', label: '连线标签' },
  { key: 'annotation', label: '注解' },
] as const

type FontPropertiesDialogProps = {
  onCancel: () => void
} & (
  | {
      scope: 'cell'
      value: Partial<LabelFont>
      defaultFont: LabelFont
      onConfirm: (font: Partial<LabelFont>) => void
    }
  | {
      scope: 'canvas'
      value: CanvasFonts
      onConfirm: (fonts: CanvasFonts) => void
    }
)

function FontFields({
  defaultFont,
  overrides,
  onChange,
}: {
  defaultFont: LabelFont
  overrides?: Partial<LabelFont>
  onChange: (font: Partial<LabelFont>) => void
}) {
  const id = useId()
  const { token } = theme.useToken()
  const font = { ...defaultFont, ...overrides }
  const selectedFamily = fontFamilies.find(
    (option) =>
      option.value === font.fontFamily || option.label === font.fontFamily,
  )
  const familyOptions = [
    ...(overrides ? [{ label: '跟随主题', value: '' }] : []),
    ...(!selectedFamily
      ? [{ label: font.fontFamily, value: font.fontFamily }]
      : []),
    ...fontFamilies,
  ]
  const sizes = FONT_SIZE_OPTIONS.includes(font.fontSize)
    ? FONT_SIZE_OPTIONS
    : [...FONT_SIZE_OPTIONS, font.fontSize].sort((a, b) => a - b)

  function setField<Field extends keyof LabelFont>(
    field: Field,
    value: LabelFont[Field] | '',
  ) {
    if (!overrides) {
      onChange({ ...defaultFont, [field]: value })
      return
    }
    const next = { ...overrides }
    if (value === '') delete next[field]
    else next[field] = value
    onChange(next)
  }

  return (
    <Form component="div" layout="vertical">
      <Form.Item label="字体" htmlFor={`${id}-family`}>
        <Select<string, (typeof fontFamilies)[number]>
          id={`${id}-family`}
          value={
            overrides && !overrides.fontFamily
              ? ''
              : (selectedFamily?.value ?? font.fontFamily)
          }
          options={familyOptions}
          showSearch={{ optionFilterProp: 'label' }}
          optionRender={({ data }) => (
            <span style={{ fontFamily: data.value }}>{data.label}</span>
          )}
          onChange={(fontFamily) => setField('fontFamily', fontFamily)}
        />
      </Form.Item>
      <div className="grid grid-cols-2 gap-x-3">
        {overrides ? (
          <>
            <Form.Item label="字重" htmlFor={`${id}-weight`}>
              <Select<LabelFont['fontWeight'] | ''>
                id={`${id}-weight`}
                value={overrides.fontWeight ?? ''}
                options={[
                  { label: '跟随主题', value: '' },
                  { label: '常规', value: 'normal' },
                  { label: '粗体', value: 'bold' },
                ]}
                onChange={(value) => setField('fontWeight', value)}
              />
            </Form.Item>
            <Form.Item label="字形" htmlFor={`${id}-style`}>
              <Select<LabelFont['fontStyle'] | ''>
                id={`${id}-style`}
                value={overrides.fontStyle ?? ''}
                options={[
                  { label: '跟随主题', value: '' },
                  { label: '正体', value: 'normal' },
                  { label: '斜体', value: 'italic' },
                ]}
                onChange={(value) => setField('fontStyle', value)}
              />
            </Form.Item>
          </>
        ) : (
          <Form.Item label="样式" htmlFor={`${id}-style`}>
            <Select<keyof typeof fontStyles>
              id={`${id}-style`}
              value={`${font.fontWeight}-${font.fontStyle}`}
              options={styleOptions}
              onChange={(style) => {
                const { fontWeight, fontStyle } = fontStyles[style]
                onChange({ ...font, fontWeight, fontStyle })
              }}
            />
          </Form.Item>
        )}
        <Form.Item label="字号" htmlFor={`${id}-size`}>
          <Select<number | ''>
            id={`${id}-size`}
            value={overrides ? (overrides.fontSize ?? '') : font.fontSize}
            options={[
              ...(overrides
                ? [
                    {
                      label: `跟随主题（${defaultFont.fontSize} px）`,
                      value: '' as const,
                    },
                  ]
                : []),
              ...sizes.map((size) => ({ value: size, label: `${size} px` })),
            ]}
            onChange={(fontSize) => setField('fontSize', fontSize)}
          />
        </Form.Item>
      </div>
      <div className="mb-2">预览</div>
      <div
        className="grid min-h-28 place-items-center border px-3 py-4 text-center"
        style={{
          ...font,
          backgroundColor: token.colorFillQuaternary,
          borderColor: token.colorBorderSecondary,
          borderRadius: token.borderRadius,
          lineHeight: 1.2,
          overflowWrap: 'anywhere',
        }}
      >
        模型 Model 123
      </div>
    </Form>
  )
}

function FontPropertiesDialog(props: FontPropertiesDialogProps) {
  const [draft, setDraft] = useState<
    CanvasFonts | { cell: Partial<LabelFont> }
  >(() => (props.scope === 'canvas' ? props.value : { cell: props.value }))

  function confirm() {
    if (props.scope === 'cell' && 'cell' in draft) {
      props.onConfirm(draft.cell)
    } else if (props.scope === 'canvas' && !('cell' in draft)) {
      props.onConfirm(draft)
    }
  }

  return (
    <Modal
      open
      centered
      width={400}
      mask={{ closable: false }}
      title={props.scope === 'canvas' ? '全局画布字体' : '字体属性'}
      okText="确定"
      cancelText="取消"
      onOk={confirm}
      onCancel={props.onCancel}
    >
      {'cell' in draft ? (
        props.scope === 'cell' && (
          <FontFields
            defaultFont={props.defaultFont}
            overrides={draft.cell}
            onChange={(cell) => setDraft({ cell })}
          />
        )
      ) : (
        <Tabs
          size="small"
          aria-label="画布字体分类"
          items={fontTargets.map(({ key, label }) => ({
            key,
            label,
            children: (
              <FontFields
                defaultFont={draft[key]}
                onChange={(font) =>
                  setDraft({ ...draft, [key]: { ...draft[key], ...font } })
                }
              />
            ),
          }))}
        />
      )}
    </Modal>
  )
}

export { FontPropertiesDialog }
