import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GUEST_SETTINGS_ID } from '@agents-hub/server-database';
import { RunSupportService } from './run-support.service';

describe('RunSupportService', () => {
  let settings: { findOne: ReturnType<typeof vi.fn> };
  let projects: { findOne: ReturnType<typeof vi.fn> };
  let backends: { find: ReturnType<typeof vi.fn>; findOne: ReturnType<typeof vi.fn> };
  let service: RunSupportService;

  beforeEach(() => {
    settings = { findOne: vi.fn() };
    projects = { findOne: vi.fn() };
    backends = { find: vi.fn(), findOne: vi.fn() };
    service = new RunSupportService(settings as never, projects as never, backends as never);
  });

  // --- requireSettings -----------------------------------------------------

  it('requireSettings returns the guest settings row', async () => {
    const row = { id: GUEST_SETTINGS_ID, concurrencyLimit: 3 };
    settings.findOne.mockResolvedValue(row);
    await expect(service.requireSettings()).resolves.toBe(row);
    expect(settings.findOne).toHaveBeenCalledWith({ where: { id: GUEST_SETTINGS_ID } });
  });

  it('requireSettings throws 503 when settings are unseeded', async () => {
    settings.findOne.mockResolvedValue(null);
    await expect(service.requireSettings()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  // --- requireProject ------------------------------------------------------

  it('requireProject returns the project', async () => {
    const project = { id: 'p1' };
    projects.findOne.mockResolvedValue(project);
    await expect(service.requireProject('p1')).resolves.toBe(project);
  });

  it('requireProject throws 404 when missing', async () => {
    projects.findOne.mockResolvedValue(null);
    await expect(service.requireProject('nope')).rejects.toBeInstanceOf(NotFoundException);
  });

  // --- requireBackend ------------------------------------------------------

  it('requireBackend returns the backend', async () => {
    const backend = { id: 'b1' };
    backends.findOne.mockResolvedValue(backend);
    await expect(service.requireBackend('b1')).resolves.toBe(backend);
  });

  it('requireBackend throws 404 when missing', async () => {
    backends.findOne.mockResolvedValue(null);
    await expect(service.requireBackend('nope')).rejects.toBeInstanceOf(NotFoundException);
  });

  // --- findBackendsByIds ---------------------------------------------------

  it('findBackendsByIds returns [] without querying for an empty list', async () => {
    await expect(service.findBackendsByIds([])).resolves.toEqual([]);
    expect(backends.find).not.toHaveBeenCalled();
  });

  it('findBackendsByIds queries by the given ids', async () => {
    const rows = [{ id: 'b1' }, { id: 'b2' }];
    backends.find.mockResolvedValue(rows);
    await expect(service.findBackendsByIds(['b1', 'b2'])).resolves.toBe(rows);
    expect(backends.find).toHaveBeenCalledTimes(1);
  });

  // --- resolveBackend ------------------------------------------------------

  it('resolveBackend uses the explicit id when provided', async () => {
    const backend = { id: 'explicit' };
    backends.findOne.mockResolvedValue(backend);
    await expect(service.resolveBackend('explicit')).resolves.toBe(backend);
    expect(backends.findOne).toHaveBeenCalledWith({ where: { id: 'explicit' } });
    // No settings lookup needed when the id is explicit.
    expect(settings.findOne).not.toHaveBeenCalled();
  });

  it('resolveBackend falls back to the configured default backend', async () => {
    const def = { id: 'default-b' };
    settings.findOne.mockResolvedValue({ defaultBackendId: 'default-b' });
    backends.findOne.mockResolvedValue(def); // resolves the default by id
    await expect(service.resolveBackend(null)).resolves.toBe(def);
    expect(backends.findOne).toHaveBeenCalledWith({ where: { id: 'default-b' } });
  });

  it('resolveBackend falls back to the first enabled backend when no default', async () => {
    const firstEnabled = { id: 'first', enabled: true };
    settings.findOne.mockResolvedValue({ defaultBackendId: null });
    backends.findOne.mockResolvedValue(firstEnabled);
    await expect(service.resolveBackend(undefined)).resolves.toBe(firstEnabled);
    expect(backends.findOne).toHaveBeenCalledWith({ where: { enabled: true } });
  });

  it('resolveBackend throws 400 when nothing is available', async () => {
    settings.findOne.mockResolvedValue(null);
    backends.findOne.mockResolvedValue(null);
    await expect(service.resolveBackend(null)).rejects.toBeInstanceOf(BadRequestException);
  });
});
