// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AccountSettingsPage } from '@/features/settings/AccountSettingsPage'
import { NotAnImageError, shrinkAvatar } from '@/utils/avatarImage'

vi.mock('@/utils/avatarImage', async (importActual) => ({
  ...(await importActual<typeof import('@/utils/avatarImage')>()),
  shrinkAvatar: vi.fn(),
}))

const updateUserAvatar = vi.fn()
vi.mock('@/context/SettingsContext', () => ({
  useSettings: () => ({
    userName: 'Sam',
    userAvatar: undefined,
    updateUserName: vi.fn(),
    updateUserAvatar,
  }),
}))

const NOT_AN_IMAGE = 'That file isn’t an image. Your photo wasn’t changed.'

function pickFile(name = 'photo.png') {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
  fireEvent.change(input, { target: { files: [new File(['x'], name)] } })
}

beforeEach(() => {
  vi.mocked(shrinkAvatar).mockReset()
  updateUserAvatar.mockReset()
})

afterEach(cleanup)

describe('AccountSettingsPage — changing the photo (#106)', () => {
  it('saves the shrunk photo, not the file as picked', async () => {
    vi.mocked(shrinkAvatar).mockResolvedValue('data:image/jpeg;base64,SMALL')
    render(<AccountSettingsPage />)

    pickFile()

    await waitFor(() => expect(updateUserAvatar).toHaveBeenCalledWith('data:image/jpeg;base64,SMALL'))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says so and keeps the photo when the file isn’t an image', async () => {
    vi.mocked(shrinkAvatar).mockRejectedValue(new NotAnImageError())
    render(<AccountSettingsPage />)

    pickFile('notes.txt')

    expect((await screen.findByRole('alert')).textContent).toBe(NOT_AN_IMAGE)
    expect(updateUserAvatar).not.toHaveBeenCalled()
  })

  it('clears the message once a real photo is picked', async () => {
    vi.mocked(shrinkAvatar).mockRejectedValueOnce(new NotAnImageError())
    vi.mocked(shrinkAvatar).mockResolvedValueOnce('data:image/jpeg;base64,SMALL')
    render(<AccountSettingsPage />)

    pickFile('notes.txt')
    await screen.findByRole('alert')
    pickFile()

    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(updateUserAvatar).toHaveBeenCalledWith('data:image/jpeg;base64,SMALL')
  })

  it('clears the message when the photo is removed', async () => {
    vi.mocked(shrinkAvatar).mockRejectedValue(new NotAnImageError())
    render(<AccountSettingsPage />)

    pickFile('notes.txt')
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: 'Remove photo' }))

    expect(screen.queryByRole('alert')).toBeNull()
    expect(updateUserAvatar).toHaveBeenCalledWith(undefined)
  })
})
