import { createServer, type AddressInfo } from 'node:net'
import { expect, it, onTestFinished } from 'vitest'
import { emptyFolder } from '../core/helper'
import { enter, openTestServer, sharedCore } from './helper'

const shared = sharedCore()

/** Another program on this computer. */
async function occupy(port = 0) {
  const program = createServer()
  await new Promise<void>((resolve) => { program.listen(port, '127.0.0.1', resolve) })
  const quit = () => new Promise<void>((resolve) => { program.close(() => resolve()) })
  onTestFinished(quit)
  return { port: (program.address() as AddressInfo).port, quit }
}

it('says so when its port is taken, chooses no other by itself, and answers there once it is free', async () => {
  const folder = await emptyFolder()
  const before = await openTestServer(shared(), { folder })
  const { address } = before.state()
  const { secret } = await before.connect('Claude Code')
  await before.close()

  const program = await occupy(Number(new URL(address).port))
  const server = await openTestServer(shared(), { folder })
  const problem = `Port ${program.port} is used by another program, so no Agent can reach HiggsFlow. Quit that program and try again. If that does not help, let HiggsFlow use another port. Each Agent then has to be connected again.`
  expect(server.state()).toMatchObject({ address, problem })
  await server.listen()
  expect(server.state()).toMatchObject({ address, problem })

  await program.quit()
  await server.listen()
  expect(server.state()).toMatchObject({ address, problem: null })
  await enter(server, secret)
  await server.listen() // pressed twice
  await enter(server, secret)
})

it('uses another port when the user says so, and stays there', async () => {
  const [folder, program] = [await emptyFolder(), await occupy()]
  const server = await openTestServer(shared(), { folder, port: program.port })
  await server.useAnotherPort()
  const { address, problem } = server.state()
  expect(problem).toBeNull()
  expect(address).not.toContain(`:${program.port}/`)
  const { secret } = await server.connect('Codex')
  await enter(server, secret)
  await server.close()
  await program.quit()

  const again = await openTestServer(shared(), { folder, port: program.port })
  expect(again.state().address).toBe(address)
  await enter(again, secret)
})
