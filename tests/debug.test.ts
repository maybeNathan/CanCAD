import { describe, it, expect, beforeAll } from 'vitest'
import Module from 'manifold-3d'
import initOC from 'replicad-opencascadejs'
import * as R from 'replicad'
import { initCore, buildShape, exportStep } from '../src/brep/core'

let oc: any
let manifold: any

beforeAll(async () => {
  oc = await initOC()
  initCore(oc)
  manifold = await Module()
  manifold.setup()
  R.setManifold(manifold)
}, 30_000)

describe('debug', () => {
  it('debug shape', () => {
    const recipe = { kind: 'box', size: [10, 10, 10] }
    const shape = buildShape(recipe)
    console.log('shape constructor:', (shape as any).constructor?.name)
    console.log('shape keys:', Object.getOwnPropertyNames(shape))
    console.log('has exportStep:', typeof (shape as any).exportStep)
    console.log('has wrapped:', 'wrapped' in shape)
    console.log('wrapped:', (shape as any).wrapped)
    shape.delete()
  })
  
  it('debug exportStep single', () => {
    const recipes = [{ kind: 'box', size: [10, 10, 10] }]
    try {
      const stepData = exportStep(recipes)
      console.log('STEP length:', stepData.length)
      console.log('STEP start:', new TextDecoder().decode(stepData.slice(0, 50)))
    } catch (e: any) {
      console.log('exportStep error:', e.message)
    }
  })
})
