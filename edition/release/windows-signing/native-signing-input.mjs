import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { nativeInputs } from './native-inputs.mjs'

const digest = bytes => createHash('sha256').update(bytes).digest('hex')

// Four locked dependency builds end exactly where the PE certificate table
// claims to start. No certificate bytes exist. The source inventory has
// already checked their original hashes and NotSigned state. Prepare only
// the isolated signing copy, retaining the original identity in the request.
export async function prepareDigestInput(path, file) {
  const source = nativeInputs.get(path)
  const record = source?.absentCertificateTable
  if (!record) return
  assert.equal(source.status, 'NotSigned')
  const input = await readFile(file)
  assert.equal(digest(input), source.sha256, 'Unexpected DLL source')
  const { bytes, offset, size, checksum, preparedSHA256 } = record
  assert.equal(input.length, bytes)
  const header = input.readUInt32LE(60)
  assert.equal(input.readUInt32LE(header), 0x4550)
  const optional = header + 24
  assert.equal(input.readUInt16LE(optional), 0x20b)
  assert.equal(offset, optional + 144)
  assert.equal(input.readUInt32LE(optional + 64), checksum)
  assert.equal(input.readUInt32LE(offset), bytes)
  assert(size > 0 && input.readUInt32LE(offset + 4) === size)
  input.fill(0, offset, offset + 8)
  assert.equal(digest(input), preparedSHA256)
  await writeFile(file, input, { flag: 'r+' })
}

// SignTool can update the PE checksum and append a certificate envelope.
// Reconstruct the original bytes in memory for the hosted request, the
// local verification preceding key use, and the final signed payload.
export async function verifyDigestImage(path, file) {
  const source = nativeInputs.get(path)
  const record = source?.absentCertificateTable
  if (!record) return
  const input = await readFile(file)
  const { bytes, offset, size, checksum } = record
  if (input.length === bytes) {
    assert.equal(digest(input), record.preparedSHA256)
    return
  }
  assert(input.length > bytes)
  assert.equal(input.readUInt32LE(offset), bytes)
  assert.equal(input.readUInt32LE(offset + 4), input.length - bytes)
  const image = input.subarray(0, bytes)
  // PE32+ CheckSum and IMAGE_DIRECTORY_ENTRY_SECURITY are 80 bytes apart.
  image.writeUInt32LE(checksum, offset - 80)
  image.writeUInt32LE(size, offset + 4)
  assert.equal(digest(image), source.sha256, 'Unexpected DLL image change')
}
