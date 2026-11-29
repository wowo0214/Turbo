import { z } from 'zod'

/**
 * 配置参数对象
 */
const simulationConfigSchema = z.object({
  Step: z.string(),
  FixedStep: z.string(),
  Solver: z.string(),
  StartTime: z.string(),
  StopTime: z.string(),
  MaxDataPoints: z.string(),
  MaxStep: z.string(),
  MinStep: z.string(),
  InitialStep: z.string(),
  RelTol: z.string(),
  AbsTol: z.string(),
})

/**
 * 编译配置参数对象
 */
const compilationConfigSchema = z.object({
  FixedStep: z.string(),
  Solver: z.string(),
  SystemTargetFile: z.string(),
  TemplateMakefile: z.string(),
  PacketSize: z.string(),
})

/**
 * Block 块对象
 */
const blockDtoSchema = z.object({
  blockType: z.string(),
  srcBlock: z.string(),
  blockName: z.string(),
  paramValues: z.record(z.string(), z.string()),
  blockPath: z.string(),
  blockUUID: z.string(),
  ladder: z.unknown().optional(),
})

/**
 * 连接线对象
 */
const lineDtoSchema = z.object({
  fromBlockName: z.string(),
  fromPortNo: z.string(),
  toBlockName: z.string(),
  toPortNo: z.string(),
  linePath: z.string(),
  fromBlockUUID: z.string(),
  toBlockUUID: z.string(),
})

/**
 * 保存信息对象
 */
const saveInfoSchema = z.object({
  uuid: z.number(),
  userId: z.number(),
  modelId: z.number(),
  modelRealName: z.string(),
  stepTime: z.number(),
  packetSize: z.number(),
  targetPlatform: z.number(),
  publicFlag: z.number(),
  testRig: z.number(),
  copyNum: z.number(),
  description: z.string(),
})

/**
 * Graph Model DTO
 * @description Graph Model DTO (Data Transfer Object)
 */
export const graphModelDtoSchema = z.object({
  userId: z.number(),
  testRig: z.number(),
  copyNum: z.number(),
  modelId: z.number(),
  modelName: z.string(),
  uuid: z.number(),
  modelRealName: z.string(),
  templateName: z.string(),
  config: z.union([simulationConfigSchema, compilationConfigSchema]),
  blocks: z.array(blockDtoSchema),
  lines: z.array(lineDtoSchema),
  option: z.record(z.string(), z.unknown()),
  saveInfo: saveInfoSchema,
})

export type GraphModelDTO = z.infer<typeof graphModelDtoSchema>
export type BlockDTO = z.infer<typeof blockDtoSchema>
export type LineDTO = z.infer<typeof lineDtoSchema>
