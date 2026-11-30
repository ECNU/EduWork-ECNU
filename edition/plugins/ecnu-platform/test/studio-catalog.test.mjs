import test from 'node:test'
import assert from 'node:assert/strict'
import { studioCatalog } from '../lib/studio-catalog.js'
import { descriptors } from '../lib/typert-schemas.js'
const origin = 'https://school.example'
const row = { id: 'future-studio', title: '未来工作台', description: '目录正文', entry_url: '/html/embedded/#/future-studio', required_scopes: ['unknown.scope'] }
test('future IDs and more than two entries pass through without business knowledge', () => {
  const rows = studioCatalog({ studios: [row, { ...row, id: 'second', entry_url: '/html/embedded/#/second' }, { ...row, id: 'third', entry_url: '/html/embedded/#/third' }] }, origin)
  assert.equal(rows.length, 3); assert.equal(rows[0].entryURL, origin + row.entry_url)
  assert.equal(descriptors.find(d => d.method === 'platformOpen').parameters[0].codec.schema.safeParse({ lease: '12345678-1234-4234-8234-123456789012', target: row.id }).success, true)
})
test('only same-origin protocol entries can receive a native message bridge', () => {
  for (const entry_url of ['https://evil.example/html/embedded/#/future-studio', '//evil.example/html/embedded/#/future-studio', '/html/embedded/?token=x#/future-studio', '/html/embedded/#/other', '/html/embedded/../../other#/future-studio', '/html/embedded/#/future-studio\n']) {
    assert.throws(() => studioCatalog({ studios: [{ ...row, entry_url }] }, origin))
  }
  assert.throws(() => studioCatalog({ studios: [row, row] }, origin))
  assert.throws(() => studioCatalog({ data: { studios: [row] } }, origin))
})
