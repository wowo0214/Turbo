/**
 * @description 常量
 */
import { GRAPH_GRID, PORT_STUB_SIZE } from 'libavoid-js/x6/constants'
// EDGE 红
const RED = '#e60000'
// EDGE 黑
const BLACK = '#000000'
const TARGETMARKER_SIZE = 15
// EDGE 线宽
const EDGE_STROKE_WIDTH = 1
// 吸附触发Threshold
const SNAP_RADIUS = 20
// 模块放置后，端口自动连接预览线悬空端点的屏幕距离（px）。
const PREVIEW_PORT_SNAP_RADIUS = 10
// 粘贴时节点偏移量
const PASTE_OFFSET = 32
// 模块名称与本体之间的间距（px）。
const MODULE_LABEL_GAP = 2
const MAX_MODULE_RESIZE_SIZE = 400
const FONT_SIZE_OPTIONS = [
  6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72,
]
// Stencil 中模块名称的字号（px）。
const STENCIL_LABEL_FONT_SIZE = 16
// Stencil 中 1×1 模块的预览基准尺寸（px）。
const STENCIL_BASE_NODE_SIZE = 45
const SUBSYSTEM_PLACEMENT_WIDTH = 200
// STENCIL节点行内间距
const STENCIL_NODE_ROW_GAP = 12
// STENCIL分组底部间距
const STENCIL_GROUP_PADDING = 12
// STENCIL左右内边距
const STENCIL_SIDE_PADDING = 10
// STENCIL最小重排宽度
const MIN_RESIZABLE_WIDTH = 10
// STENCIL节点垂直间距
const STENCIL_NODE_COLUMN_GAP = 12
// 键盘事件节流时间
const KEY_THROTTLE_TIME = 800
// 模型保存事件
const SAVE_MODEL_EVENT = 'model:save'
const COMPILE_MODEL_EVENT = 'model:compile'
const GRAPH_PAGE_WIDTH = 3000
const GRAPH_PAGE_HEIGHT = 2000
// Entry Graph 的固定 ID；模型名称不得复用为图层 ID。
const ROOT_GRAPH_ID = 'root' as const
// target connectionPoint 相对 anchor 的偏移量（负值 = 线段终点提前于 port）
const EDGE_TARGET_CP_OFFSET = -5
// Port 出线方向保留的固定线段长度
// EDGE Wrapper 的宽度
const EDGE_WRAPPER_WIDTH = 20
// sourceArrowhead StrokeWdith
const SOURCE_ARROWHEAD_STROKE_WIDTH = 3
// targetArrowhead StrokeWidth
const TARGET_ARROWHEAD_STROKE_WIDTH = 10
// 联系人邮箱
const CONTACT_ME_EMAIL = 'hs@sustech.edu.cn'
// Ctrl/Meta + wheel 缩放档位
const WHEEL_ZOOM_LEVELS = [0.5, 0.6, 0.8, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5]
// 右键拖拽复制触发阈值
const RIGHT_DRAG_COPY_THRESHOLD = 5
// Edge 悬浮工具的基础 class 与可见状态 class
const HOVER_EDGE_TOOL_CLASS = 'edge-hover-tool'
const HOVER_EDGE_TOOL_VISIBLE_CLASS = 'edge-hover-tool-visible'
// 上传图片大小上限（MiB / Bytes）
const IMAGE_FILE_MAX_MIB = 2
const IMAGE_FILE_MAX_SIZE = IMAGE_FILE_MAX_MIB * 1024 * 1024
export {
  GRAPH_GRID,
  RED,
  BLACK,
  TARGETMARKER_SIZE,
  SNAP_RADIUS,
  PREVIEW_PORT_SNAP_RADIUS,
  EDGE_STROKE_WIDTH,
  PASTE_OFFSET,
  MODULE_LABEL_GAP,
  MAX_MODULE_RESIZE_SIZE,
  FONT_SIZE_OPTIONS,
  STENCIL_LABEL_FONT_SIZE,
  STENCIL_BASE_NODE_SIZE,
  SUBSYSTEM_PLACEMENT_WIDTH,
  STENCIL_NODE_ROW_GAP,
  STENCIL_GROUP_PADDING,
  STENCIL_SIDE_PADDING,
  MIN_RESIZABLE_WIDTH,
  STENCIL_NODE_COLUMN_GAP,
  KEY_THROTTLE_TIME,
  SAVE_MODEL_EVENT,
  COMPILE_MODEL_EVENT,
  GRAPH_PAGE_WIDTH,
  GRAPH_PAGE_HEIGHT,
  ROOT_GRAPH_ID,
  EDGE_TARGET_CP_OFFSET,
  PORT_STUB_SIZE,
  EDGE_WRAPPER_WIDTH,
  SOURCE_ARROWHEAD_STROKE_WIDTH,
  TARGET_ARROWHEAD_STROKE_WIDTH,
  CONTACT_ME_EMAIL,
  WHEEL_ZOOM_LEVELS,
  RIGHT_DRAG_COPY_THRESHOLD,
  HOVER_EDGE_TOOL_CLASS,
  HOVER_EDGE_TOOL_VISIBLE_CLASS,
  IMAGE_FILE_MAX_MIB,
  IMAGE_FILE_MAX_SIZE,
}
