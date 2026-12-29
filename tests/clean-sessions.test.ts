import { describe, expect, test, type TestBody } from 'claude-code/testing'

import { CURRENT, Disk, engine, id, line, NOW, ROOT, transcript, usual } from './disk'

const pane = (bodyRows = 40, bodyColumns = 90) =>
  ({
    plugin: 'clean-sessions',
    component: 'Pane',
    requestId: 'clean-sessions',
    props: {
      title: 'Clean sessions',
      isFocused: true,
      bodyColumns,
      placement: 'inline',
      scroll: { offset: 0, bodyRows },
      view: {},
    },
  }) as const

const run = {
  command: 'clean-sessions',
  args: '',
  origin: { kind: 'composer' },
  presentation: { isFullscreen: false, columns: 100 },
} as const
type Kit = Parameters<TestBody>[0]

type Ui = Pick<Awaited<ReturnType<Kit['ui']['mount']>>, 'findAll'>

/** A button by its session, trash entry or `do-` key, whichever list it was drawn for. */
const findKey = async (ui: Ui, key: string) =>
  (await ui.findAll({ type: 'Button' })).find(one => one.key?.replace(/@\d+$/, '') === key)

const open = async ($: Kit, rows?: number, columns?: number) => {
  await $.command.run(run)
  const ui = await $.ui.mount({ ...pane(rows, columns), surface: 'terminal' })
  const text = async () => (await ui.findAll({ type: 'Text' })).map(one => one.text).join('\n')
  const labels = async () =>
    (await ui.findAll({ type: 'Button' })).map(one => String(one.props.label))
  const find = (key: string) => findKey(ui, key)
  const press = async (key: string) => ui.press({ key: (await find(key))?.key ?? key })
  return { ui, text, labels, find, press }
}

describe('the list', () => {
  test('draws on every surface that has panes', async ($, on) => {
    engine(on, usual())
    await $.command.run(run)
    for (const surface of ['terminal', 'desktop', 'vscode'] as const) {
      const ui = await $.ui.mount({ ...pane(), surface })
      expect((await findKey(ui, id(2)))?.props.label).toMatch(/Fix the cart/)
      await ui.unmount()
    }
  })

  test('every text names its color, so none takes the terminal default', async ($, on) => {
    const disk = usual()
    for (let n = 10; n < 60; n += 1) disk.put(`projects/-work-shop/${id(n)}.jsonl`, transcript(`S${n}`))
    engine(on, disk)
    const { ui, press } = await open($, 20)
    const check = async () => {
      for (const one of await ui.findAll({ type: 'Text' })) expect(typeof one.props.color).toBe('string')
      for (const one of await ui.findAll({ type: 'Button' })) {
        // A bare string would be drawn in the terminal's own color.
        expect(one.children).toHaveLength(1)
        expect(typeof one.children[0]).toBe('object')
      }
    }
    await check()
    await press('next')
    await press('do-a')
    await press('do-d')
    await press('do-t')
    await press('do-a')
    await press('do-x')
    await check()
  })

  test('shows this project, newest first, and locks what is open', async ($, on) => {
    engine(on, usual())
    const { ui, text, labels } = await open($)
    const rows = (await labels()).filter(label => label.startsWith('['))
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatch(/Fix the cart/)
    expect(rows[1]).toMatch(/Add tests/)
    expect(rows[2]).toMatch(/\(empty\)/)
    expect(await findKey(ui, CURRENT)).toBeUndefined()
    expect(await findKey(ui, id(4))).toBeUndefined()
    expect(await text()).toMatch(/Now\nthis session/)
    expect(await text()).toMatch(/Open elsewhere\nopen/)
  })

  test('reads a title from the end of a long transcript', async ($, on) => {
    const disk = usual()
    const filler = line({ type: 'assistant', message: { content: 'y'.repeat(1000) } }).repeat(300)
    disk.put(
      `projects/-work-shop/${id(7)}.jsonl`,
      transcript('Early title') + filler + line({ type: 'custom-title', customTitle: 'My name' }) +
        line({ type: 'ai-title', aiTitle: 'Late title' }),
    )
    engine(on, disk)
    const { ui } = await open($)
    expect((await findKey(ui, id(7)))?.props.label).toMatch(/My name/)
  })

  test('an app note is never a title, and control characters are dropped', async ($, on) => {
    const disk = usual()
    disk.put(
      `projects/-work-shop/${id(7)}.jsonl`,
      line({ type: 'user', message: { content: '<command-name>/clear</command-name>' } }) +
        line({ type: 'user', message: { content: [{ type: 'text', text: 'real\n\u001b[31mwords' }] } }),
    )
    engine(on, disk)
    const { ui } = await open($)
    expect((await findKey(ui, id(7)))?.props.label).toMatch(/^\[ \] real \[31mwords · /)
  })

  test('pages so that all of it fits, with no row lost', async ($, on) => {
    const disk = usual()
    for (let n = 10; n < 60; n += 1) disk.put(`projects/-work-shop/${id(n)}.jsonl`, transcript(`S${n}`))
    engine(on, disk)
    for (const rows of [12, 15, 24]) {
      const { ui, text, press } = await open($, rows, 60)
      const seen = new Set<string>()
      for (;;) {
        const buttons = await ui.findAll({ type: 'Button' })
        const list = buttons.filter(one => /^0000/.test(one.key ?? ''))
        for (const one of list) {
          seen.add(one.key as string)
        }
        expect(list.length <= rows - 4).toBe(true)
        if (!buttons.some(one => one.key === 'next')) break
        await press('next')
      }
      expect(seen.size).toBe(53)
      expect(await text()).toMatch(/ (\d+)\/\1 /)
      await ui.unmount()
    }
  })

  test('all projects shows the others, and changing the scope drops marks', async ($, on) => {
    engine(on, usual())
    const { ui, press, labels } = await open($)
    await press(id(2))
    await press('do-g')
    expect((await findKey(ui, id(6)))?.props.label).toMatch(/Write a post · blog/)
    expect((await labels()).some(label => label.startsWith('[x]'))).toBe(false)
  })
})

describe('moving to the trash', () => {
  test('moves the session whole, and nothing else', async ($, on) => {
    const disk = usual()
    const before = new Map([...disk.files].map(([path, file]) => [path, file.text]))
    engine(on, disk)
    const { text, press } = await open($)
    await press(id(2))
    await press('do-d')

    expect(disk.paths('projects').some(path => path.includes(id(2)))).toBe(false)
    expect(disk.paths('file-history')).toEqual([])
    expect(disk.dirs.has(`${ROOT}/projects/-work-shop/${id(2)}`)).toBe(false)
    const entry = `clean-sessions-trash/${NOW}-${id(2)}`
    expect(disk.paths('clean-sessions-trash')).toEqual(
      [
        `${entry}/files/file-history/${id(2)}/v1`,
        `${entry}/files/projects/-work-shop/${id(2)}.jsonl`,
        `${entry}/files/projects/-work-shop/${id(2)}/subagents/agent.jsonl`,
        `${entry}/files/projects/-work-shop/${id(2)}/tool-results/a.txt`,
        `${entry}/manifest.json`,
      ].sort(),
    )
    for (const [path, words] of before) {
      if (!path.includes(id(2))) expect(disk.files.get(path)?.text).toBe(words)
    }
    expect(await text()).toMatch(/Moved to the trash: 1 session/)
  })

  test('mark all leaves out this session and the open ones', async ($, on) => {
    const disk = usual()
    engine(on, disk)
    const { press } = await open($)
    await press('do-g')
    await press('do-a')
    await press('do-d')
    expect(disk.paths('projects')).toEqual(
      [
        `projects/-work-shop/${CURRENT}.jsonl`,
        `projects/-work-shop/${id(4)}.jsonl`,
        'projects/-work-shop/memory/MEMORY.md',
      ].sort(),
    )
  })

  test('mark empty marks only sessions with nothing in them', async ($, on) => {
    engine(on, usual())
    const { press, labels } = await open($)
    await press('do-e')
    const marked = (await labels()).filter(label => label.startsWith('[x]'))
    expect(marked).toHaveLength(1)
    expect(marked[0]).toMatch(/\(empty\)/)
  })

  test('leaves a session that was opened after the list was read', async ($, on) => {
    const disk = usual()
    engine(on, disk)
    const { press, text } = await open($)
    await press(id(2))
    await press(id(3))
    disk.put('sessions/12.json', JSON.stringify({ pid: 12, sessionId: id(2) }))
    await press('do-d')
    expect(disk.paths('projects').includes(`projects/-work-shop/${id(2)}.jsonl`)).toBe(true)
    expect(disk.paths('projects').includes(`projects/-work-shop/${id(3)}.jsonl`)).toBe(false)
    expect(await text()).toMatch(/Left alone: "Fix the cart": it is open/)
  })

  test('leaves a session that grew after the list was read', async ($, on) => {
    const disk = usual()
    engine(on, disk)
    const { press, text } = await open($)
    await press(id(3))
    disk.put(`projects/-work-shop/${id(3)}.jsonl`, `${transcript('Add tests')}{}\n`, NOW)
    await press('do-d')
    expect(disk.paths('clean-sessions-trash')).toEqual([])
    expect(await text()).toMatch(/used after this list was read/)
  })

  test('touches nothing when it cannot tell which sessions are open', async ($, on) => {
    const disk = usual()
    engine(on, disk)
    const { press, text } = await open($)
    await press(id(2))
    const before = disk.paths()
    disk.put('sessions/11.json', '{half')
    await press('do-d')
    expect(disk.paths()).toEqual(before)
    expect(await text()).toMatch(/Stopped|Left alone/)
  })

  test('puts everything back when a move fails half way', async ($, on) => {
    const disk = usual()
    engine(on, disk)
    const { press, text } = await open($)
    const before = disk.paths()
    disk.failRenameOf = `-work-shop/${id(2)}.jsonl`
    await press(id(2))
    await press('do-d')
    expect(disk.paths()).toEqual(before)
    expect(await text()).toMatch(/EIO/)
  })

  test('leaves a session whose folder holds something that is no file, folder or link', async ($, on) => {
    const disk = usual()
    disk.others.add(`${ROOT}/projects/-work-shop/${id(2)}/pipe`)
    engine(on, disk)
    const { press, text } = await open($)
    const before = disk.paths()
    await press(id(2))
    await press('do-d')
    expect(disk.paths()).toEqual(before)
    expect(await text()).toMatch(/not a file, a folder or a link/)
  })

  test('leaves a session whose transcript became a link', async ($, on) => {
    const disk = usual()
    engine(on, disk)
    const { press, text } = await open($)
    await press(id(3))
    const own = `${ROOT}/projects/-work-shop/${id(3)}.jsonl`
    disk.files.set('/elsewhere/real.jsonl', disk.files.get(own) as never)
    disk.files.delete(own)
    disk.links.set(own, '/elsewhere/real.jsonl')
    await press('do-d')
    expect(disk.links.get(own)).toBe('/elsewhere/real.jsonl')
    expect(disk.paths('clean-sessions-trash')).toEqual([])
    expect(await text()).toMatch(/not a plain file/)
  })
})

describe('the keyboard', () => {
  const first = async (ui: Ui) =>
    (await ui.findAll({ type: 'Button' })).find(one => String(one.props.label).startsWith('['))

  test('lands on the first row of every new list, under a key not drawn before', async ($, on) => {
    const focused = engine(on, usual())
    const { ui, press } = await open($)
    const seen = new Set((await ui.findAll({ type: 'Button' })).map(one => one.key))
    for (const key of ['do-s', 'do-s', 'do-g', 'do-a', 'do-d', 'do-t']) {
      await press(key)
      if (key === 'do-a') continue // the same list, with other marks
      const row = await first(ui)
      // A key drawn before would put Claude Code's mark where that row used to be.
      if (row !== undefined) expect(seen.has(row.key)).toBe(false)
      expect(focused.at(-1)).toBe(row?.key ?? (await findKey(ui, 'do-t'))?.key)
      for (const one of await ui.findAll({ type: 'Button' })) seen.add(one.key)
    }
  })

  test('goes to the trash key when a list has no row to mark', async ($, on) => {
    const focused = engine(on, usual())
    const { ui, press } = await open($)
    await press('do-t')
    expect(await first(ui)).toBeUndefined()
    expect(focused.at(-1)).toBe((await findKey(ui, 'do-t'))?.key)
  })

  test('asks "delete forever?" with the keyboard on no', async ($, on) => {
    const focused = engine(on, usual())
    const { press } = await open($)
    await press(id(2))
    await press('do-d')
    await press('do-t')
    await press('do-a')
    await press('do-x')
    expect(focused.at(-1)).toBe('do-n')
  })
})

describe('the trash', () => {
  test('restoring puts every file back as it was', async ($, on) => {
    const disk = usual()
    const before = new Map(disk.files)
    engine(on, disk)
    const { press, ui } = await open($)
    await press(id(2))
    await press('do-d')
    await press('do-t')
    await press(`${NOW}-${id(2)}`)
    await press('do-r')
    expect(new Map([...disk.files].sort())).toEqual(new Map([...before].sort()))
    await press('do-t')
    expect((await findKey(ui, id(2)))?.props.label).toMatch(/Fix the cart/)
  })

  test('never restores over a session that is there', async ($, on) => {
    const disk = usual()
    engine(on, disk)
    const { press, text } = await open($)
    await press(id(3))
    await press('do-d')
    disk.put(`projects/-work-shop/${id(3)}.jsonl`, 'a newer one')
    await press('do-t')
    await press(`${NOW}-${id(3)}`)
    await press('do-r')
    expect(disk.files.get(`${ROOT}/projects/-work-shop/${id(3)}.jsonl`)?.text).toBe('a newer one')
    expect(disk.paths('clean-sessions-trash')).toHaveLength(2)
    expect(await text()).toMatch(/already in place/)
  })

  test('deletes forever only after a yes', async ($, on) => {
    const disk = usual()
    engine(on, disk)
    const { press, ui } = await open($)
    await press(id(3))
    await press('do-d')
    const rest = disk.paths().filter(path => !path.startsWith('clean-sessions-trash'))
    await press('do-t')
    await press(`${NOW}-${id(3)}`)
    await press('do-x')
    expect(disk.paths('clean-sessions-trash')).toHaveLength(2)
    await press('do-n')
    expect(await findKey(ui, 'do-y')).toBeUndefined()
    await press('do-x')
    await press('do-y')
    expect(disk.paths('clean-sessions-trash')).toEqual([])
    expect(disk.paths()).toEqual(rest)
  })

  for (const file of [
    '../outside.txt',
    `projects/-work-shop/${id(8)}/../../../settings.json`,
    'settings.json',
    'projects/-work-shop/memory/MEMORY.md',
  ]) {
    test(`refuses a manifest that names ${file}`, async ($, on) => {
      const disk = usual()
      const entry = `clean-sessions-trash/5-${id(8)}`
      disk.put(`${entry}/manifest.json`, JSON.stringify({ version: 1, id: id(8), files: [file] }))
      disk.put(`${entry}/files/${file}`, 'evil')
      engine(on, disk)
      const before = disk.paths()
      const { press, ui, text } = await open($)
      await press('do-t')
      expect((await findKey(ui, `5-${id(8)}`))?.props.label).toMatch(/cannot be restored/)
      await press(`5-${id(8)}`)
      await press('do-r')
      expect(disk.paths()).toEqual(before)
      expect(await text()).toMatch(/outside the session/)
    })
  }
})

describe('a session that holds links', () => {
  const FOLDER = `projects/-work-shop/${id(2)}`
  const OTHER = `projects/-work-shop/${id(3)}`
  const ENTRY = `clean-sessions-trash/${NOW}-${id(2)}`

  /** Links to a file and a folder of another session, to one that is gone, and in the edit history. */
  const linked = () => {
    const disk = usual()
    disk.put(`${OTHER}/subagents/agent.jsonl`, 'of the other session')
    disk.link(`${FOLDER}/subagents/file.jsonl`, `${ROOT}/${OTHER}/subagents/agent.jsonl`)
    disk.link(`${FOLDER}/subagents/folder`, `${ROOT}/${OTHER}/subagents`)
    disk.link(`${FOLDER}/subagents/dead.jsonl`, `${ROOT}/projects/-work-shop/${id(9)}/gone.jsonl`)
    disk.link(`${FOLDER}/subagents/${id(2)}.jsonl`, '/elsewhere/named-as-the-session')
    disk.put(`file-history/${id(2)}/old/${id(2)}.jsonl`, 'old words')
    disk.link(`file-history/${id(2)}/v2`, `${ROOT}/file-history/${id(9)}/v2`)
    return disk
  }
  const texts = (disk: Disk) => [...disk.files].map(([path, file]) => [path, file.text]).sort()

  test('goes to the trash; its links stay, and what they point to is not touched', async ($, on) => {
    const disk = linked()
    const links = new Map(disk.links)
    const others = texts(disk).filter(([path]) => !path?.includes(id(2)))
    engine(on, disk)
    const { press, text } = await open($)
    await press(id(2))
    await press('do-d')
    expect(await text()).toMatch(/Moved to the trash: 1 session/)
    expect(disk.paths('projects').some(path => path.includes(id(2)))).toBe(false)
    expect(disk.paths('file-history')).toEqual([])
    expect(disk.links).toEqual(links)
    expect(texts(disk).filter(([path]) => !path?.includes(id(2)))).toEqual(others)
    // A folder that holds no link does not stay behind.
    expect(disk.dirs.has(`${ROOT}/${FOLDER}/tool-results`)).toBe(false)
  })

  test('comes back whole', async ($, on) => {
    const disk = linked()
    const links = new Map(disk.links)
    const before = texts(disk)
    engine(on, disk)
    const { press } = await open($)
    await press(id(2))
    await press('do-d')
    await press('do-t')
    await press(`${NOW}-${id(2)}`)
    await press('do-r')
    expect(texts(disk)).toEqual(before)
    expect(disk.links).toEqual(links)
    expect(disk.paths('clean-sessions-trash')).toEqual([])
  })

  const deleteForever = async (press: (key: string) => Promise<unknown>) => {
    await press('do-t')
    await press(`${NOW}-${id(2)}`)
    await press('do-x')
    await press('do-y')
  }

  test('is deleted forever with its links, and never what they point to', async ($, on) => {
    const disk = linked()
    const others = texts(disk).filter(([path]) => !path?.includes(id(2)))
    engine(on, disk)
    const { press } = await open($)
    await press(id(2))
    await press('do-d')
    await deleteForever(press)
    expect(disk.links.size).toBe(0)
    expect(texts(disk)).toEqual(others)
    for (const dir of [FOLDER, `file-history/${id(2)}`, ENTRY]) {
      expect(disk.dirs.has(`${ROOT}/${dir}`)).toBe(false)
    }
  })

  test('is put back when a move fails half way, links and all', async ($, on) => {
    const disk = linked()
    const links = new Map(disk.links)
    const before = texts(disk)
    disk.failRenameOf = `-work-shop/${id(2)}.jsonl`
    engine(on, disk)
    const { press, text } = await open($)
    await press(id(2))
    await press('do-d')
    expect(await text()).toMatch(/EIO/)
    expect(texts(disk)).toEqual(before)
    expect(disk.links).toEqual(links)
  })

  test('is never followed where its own folder is the link', async ($, on) => {
    const disk = usual()
    disk.put(`${OTHER}/tool-results/a.txt`, 'of the other session')
    disk.link(`projects/-work-shop/${id(5)}`, `${ROOT}/${OTHER}`)
    const others = texts(disk).filter(([path]) => !path?.includes(id(5)))
    engine(on, disk)
    const { press } = await open($)
    await press(id(5))
    await press('do-d')
    expect(disk.paths(`clean-sessions-trash/${NOW}-${id(5)}/files`)).toHaveLength(1)
    await press('do-t')
    await press(`${NOW}-${id(5)}`)
    await press('do-x')
    await press('do-y')
    expect(disk.links.size).toBe(0)
    expect(texts(disk)).toEqual(others)
  })

  test('keeps the links of a session that is back in place when its old copy is deleted', async ($, on) => {
    const disk = linked()
    const links = new Map(disk.links)
    engine(on, disk)
    const { press } = await open($)
    await press(id(2))
    await press('do-d')
    disk.put(`${FOLDER}.jsonl`, transcript('Back again'))
    await deleteForever(press)
    expect(disk.paths('clean-sessions-trash')).toEqual([])
    expect(disk.links).toEqual(links)
  })

  for (const other of ['in the trash', 'in another project']) {
    test(`keeps the links while another copy needs them, ${other}`, async ($, on) => {
      const disk = linked()
      const links = new Map(disk.links)
      engine(on, disk)
      const { press } = await open($)
      await press(id(2))
      await press('do-d')
      if (other === 'in the trash') disk.put(`clean-sessions-trash/7-${id(2)}/manifest.json`, '{}')
      else disk.put(`projects/-work-blog/${id(2)}.jsonl`, transcript('Moved'))
      await deleteForever(press)
      expect(disk.paths(ENTRY)).toEqual([])
      expect(disk.links).toEqual(links)
    })
  }

  test('stays in the trash, links and all, when it cannot be deleted whole', async ($, on) => {
    const disk = linked()
    const links = new Map(disk.links)
    engine(on, disk)
    const { press, text } = await open($)
    await press(id(2))
    await press('do-d')
    disk.failRemoveOf = `-work-shop/${id(2)}.jsonl`
    await deleteForever(press)
    expect(await text()).toMatch(/EPERM/)
    expect(disk.links).toEqual(links)
    disk.failRemoveOf = undefined
    disk.failReadOf = 'manifest.json'
    await press('do-x')
    await press('do-y')
    expect(disk.links).toEqual(links)
    expect(disk.paths(ENTRY)).toContain(`${ENTRY}/manifest.json`)
  })

  test('stays where it is when a name in it could not be restored', async ($, on) => {
    const disk = usual()
    disk.link(`${FOLDER}/a\\b`, '/elsewhere')
    const before = texts(disk)
    engine(on, disk)
    const { press, text } = await open($)
    await press(id(2))
    await press('do-d')
    expect(texts(disk)).toEqual(before)
    expect(await text()).toMatch(/could not be restored/)
  })

  test('removes no file that took the place of a link, nor a link it did not record', async ($, on) => {
    const disk = linked()
    engine(on, disk)
    const { press } = await open($)
    await press(id(2))
    await press('do-d')
    disk.links.delete(`${ROOT}/${FOLDER}/subagents/dead.jsonl`)
    disk.put(`${FOLDER}/subagents/dead.jsonl`, 'a real one')
    disk.link(`${FOLDER}/subagents/new.jsonl`, '/elsewhere/new')
    await deleteForever(press)
    expect(disk.paths(FOLDER)).toEqual([`${FOLDER}/subagents/dead.jsonl`])
    expect([...disk.links.keys()]).toEqual([`${ROOT}/${FOLDER}/subagents/new.jsonl`])
  })

  test('is not restored over a dead link that took a file\'s place', async ($, on) => {
    const disk = usual()
    engine(on, disk)
    const { press, text } = await open($)
    await press(id(3))
    await press('do-d')
    const own = `projects/-work-shop/${id(3)}.jsonl`
    disk.link(own, '/elsewhere/gone')
    const before = texts(disk)
    await press('do-t')
    await press(`${NOW}-${id(3)}`)
    await press('do-r')
    expect(texts(disk)).toEqual(before)
    expect(disk.links.get(`${ROOT}/${own}`)).toBe('/elsewhere/gone')
    expect(await text()).toMatch(/already in place/)
  })

  test('refuses a manifest that names a link outside the session', async ($, on) => {
    const disk = usual()
    const own = `projects/-work-shop/${id(8)}.jsonl`
    const entry = `clean-sessions-trash/5-${id(8)}`
    disk.link('settings.json', '/dotfiles/settings.json')
    disk.put(
      `${entry}/manifest.json`,
      JSON.stringify({ version: 1, id: id(8), files: [own], links: ['settings.json'] }),
    )
    disk.put(`${entry}/files/${own}`, transcript('Old'))
    engine(on, disk)
    const { press, ui } = await open($)
    await press('do-t')
    expect((await findKey(ui, `5-${id(8)}`))?.props.label).toMatch(/cannot be restored/)
    await press(`5-${id(8)}`)
    await press('do-x')
    await press('do-y')
    expect(disk.paths('clean-sessions-trash')).toEqual([])
    expect(disk.links.size).toBe(1)
  })
})

test('says so where there is no window to draw in', async ($, on) => {
  engine(on, new Disk(), false)
  const answer = await $.command.run(run)
  expect(answer?.text).toMatch(/needs a window/)
})
