import { DataStore } from '../repositories/interfaces';

export interface ListenerDto {
  id: string;
  name: string;
  ratePerMinute: number;
  isAvailable: boolean;
}

export class ListenerService {
  constructor(private readonly store: DataStore) {}

  async listListeners(): Promise<ListenerDto[]> {
    return this.store.transaction(async (tx) => {
      const listeners = await tx.listListeners();
      return listeners.map((l) => ({
        id: l.id,
        name: l.name,
        ratePerMinute: l.ratePerMinute,
        isAvailable: l.isAvailable,
      }));
    });
  }
}
