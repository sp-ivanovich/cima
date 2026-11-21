import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { generateScript } from '../src/main/catia/generator'
import { inspectScript, setParametersScript, statusScript } from '../src/main/catia/aux-scripts'
import { writeScript, parseLine } from '../src/main/catia/runner'
import { EXAMPLES } from '../src/shared/model/examples'
import type { CatiaScriptOptions } from '../src/shared/catia/types'

const isWin = process.platform === 'win32'
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cima-gen-'))

const opts = (o: Partial<CatiaScriptOptions> = {}): CatiaScriptOptions => ({
  target: 'v5',
  flavor: 'vbs',
  connect: 'attach',
  createParameters: true,
  createFormulas: true,
  applyColors: true,
  ...o,
})

/** Compiles (and runs the harmless top-level part of) a script with the real VBScript engine. */
function compile(name: string, text: string, args: string[] = []): void {
  const file = path.join(tmp, name)
  writeScript(file, text)
  try {
    execFileSync('cscript.exe', ['//nologo', '//U', file, ...args], { windowsHide: true, timeout: 20000 })
  } catch (e) {
    const err = e as { stdout?: Buffer; stderr?: Buffer }
    const out = Buffer.concat([err.stdout ?? Buffer.alloc(0), err.stderr ?? Buffer.alloc(0)]).toString('utf16le')
    throw new Error(`cscript failed for ${name}:\n${out}`)
  }
}

describe('CATIA script generator', () => {
  for (const ex of EXAMPLES) {
    for (const target of ['v5', '3dx'] as const) {
      it(`${ex.id} (${target}) generates valid VBScript`, () => {
        const text = generateScript({ model: ex.model, overrides: {}, options: opts({ target, saveDirectory: 'C:\\Temp\\CIMA out', exportStep: true }) })
        expect(text).toContain('Sub CimaRun()')
        expect(text).not.toMatch(/\bNaN\b|undefined|Infinity/)
        if (isWin) compile(`${ex.id}-${target}.vbs`, text, ['--check'])
        const macro = generateScript({ model: ex.model, overrides: {}, options: opts({ target, flavor: 'catscript' }) })
        expect(macro).toContain('Sub CATMain()')
        expect(macro).not.toContain('WScript')
        if (isWin) compile(`${ex.id}-${target}.catvbs.vbs`, macro)
      })
    }
  }

  it('sets explicit sketch axes and formulas', () => {
    const text = generateScript({ model: EXAMPLES[0]!.model, overrides: { 'flange.thickness': 20 }, options: opts() })
    // Pad on XY with explicit absolute axis
    expect(text).toContain('CimaSketch(0, 0, 0, 1, 0, 0, 0, 1, 0)')
    expect(text).toContain('G_SF.AddNewPad(sk, 20)')
    expect(text).toMatch(/CimaFormula "CIMA_disc_length_\d+", feat\.FirstLimit\.Dimension, "thickness", "`thickness`"/)
    // Derived parameter formula, with units on literals
    expect(text).toMatch(/CimaFormula "CIMA_param_pcd_\d+", prm\(\d+\), "\(outer_d \+ bore_d\) \/ 2"/)
    // 6 hole features from the circular repeat
    expect(text.match(/G_SF\.AddNewHoleFromSketch\(/g)?.length).toBe(6)
  })

  it('assembly positions use columns of R and translation', () => {
    const ex = EXAMPLES.find((e) => e.id === 'assembly')!
    const text = generateScript({ model: ex.model, overrides: {}, options: opts() })
    expect(text).toContain('root.Products.AddComponent(PDOC0.Product)')
    expect(text).toContain('inst.Position.SetComponents arr')
    expect(text).toContain('arr(11) = 130') // top plate z = plate_t + col_h
    expect(text).toContain('cons.AddMonoEltCst 0, rf')
  })

  it('aux scripts compile', () => {
    if (!isWin) return
    compile('status.vbs', statusScript().replace('On Error Resume Next', 'WScript.Quit 0\nOn Error Resume Next'))
    compile('inspect.vbs', inspectScript().replace('On Error Resume Next', 'WScript.Quit 0\nOn Error Resume Next'))
    compile('setparams.vbs', setParametersScript([{ name: 'width', value: 12.5 }]).replace('On Error Resume Next', 'WScript.Quit 0\nOn Error Resume Next'))
  })

  it('parses machine-readable lines', () => {
    expect(parseLine('@@CIMA@@{"t":"saved","path":"C:\\\\a.CATPart"}')).toEqual({ t: 'saved', path: 'C:\\a.CATPart' })
    expect(parseLine('hello')).toBeNull()
  })
})
