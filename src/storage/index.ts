import type { CreateLocalArchive } from '@/contracts';
import { createLocalArchiveWith } from './archive';

export const createLocalArchive: CreateLocalArchive = () => createLocalArchiveWith();
