const IMAGE_FILE_MAX_MIB = 2
const IMAGE_FILE_MAX_SIZE = IMAGE_FILE_MAX_MIB * 1024 * 1024
const IMAGE_FILE_SIZE_ERROR = `图片不能超过 ${IMAGE_FILE_MAX_MIB} MiB`

function selectImageFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    input.hidden = true
    document.body.appendChild(input)

    const finish = (file: File | null) => {
      input.remove()
      resolve(file)
    }

    input.addEventListener('change', () => finish(input.files?.[0] ?? null), {
      once: true,
    })
    input.addEventListener('cancel', () => finish(null), { once: true })
    input.click()
  })
}

function readImageFileAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener('load', () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('图片读取结果不是 data URL'))
        return
      }
      resolve(reader.result)
    })
    reader.addEventListener('error', () => {
      reject(reader.error ?? new Error('图片读取失败'))
    })
    reader.readAsDataURL(file)
  })
}

async function selectImageDataUrl(onInvalid: (text: string) => void) {
  const file = await selectImageFile()
  if (!file) return null
  if (!file.type.startsWith('image/')) {
    onInvalid('请选择图片文件')
    return null
  }
  if (file.size > IMAGE_FILE_MAX_SIZE) {
    onInvalid(IMAGE_FILE_SIZE_ERROR)
    return null
  }
  return readImageFileAsDataURL(file)
}

export { IMAGE_FILE_MAX_SIZE, selectImageDataUrl }
