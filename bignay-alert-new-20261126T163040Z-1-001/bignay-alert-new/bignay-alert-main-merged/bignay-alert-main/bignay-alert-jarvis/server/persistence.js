import { MongoClient } from 'mongodb';

const MAP_BUCKETS = [
  'users',
  'userProfiles',
  'pendingRegistrations',
  'zones',
  'incidents',
  'incidentMessages',
  'responders',
  'announcements',
  'hotlines',
  'evacuationCenters',
  'rollCallEvents',
  'arrivalEvents',
  'pushSubscriptions',
];

const ARRAY_BUCKETS = ['notifications', 'safetyCheckIns', 'activityLogs'];

function snapshotStore(store) {
  const records = [];
  for (const bucket of MAP_BUCKETS) {
    let order = 0;
    for (const [key, value] of store[bucket]) {
      records.push({
        _id: `${bucket}:${encodeURIComponent(String(key))}`,
        bucket,
        key: String(key),
        order: order++,
        value: structuredClone(value),
      });
    }
  }
  for (const bucket of ARRAY_BUCKETS) {
    for (const [index, value] of store[bucket].entries()) {
      const key = value.id ? String(value.id) : String(index);
      records.push({
        _id: `${bucket}:${encodeURIComponent(key)}`,
        bucket,
        key,
        order: index,
        value: structuredClone(value),
      });
    }
  }
  return records;
}

export class MongoStorePersistence {
  constructor(uri, databaseName = 'bignay_alert', collectionName = 'jarvis_state') {
    if (!uri) {
      throw new Error('MONGODB_URI must be configured to run the persistent Jarvis server.');
    }
    this.client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
    this.databaseName = databaseName;
    this.collectionName = collectionName;
    this.collection = null;
    this.pendingWrite = Promise.resolve();
    this.lastWriteError = null;
  }

  async loadOrSeed(seedStore) {
    await this.client.connect();
    this.collection = this.client.db(this.databaseName).collection(this.collectionName);
    const records = await this.collection.find({}).toArray();
    if (records.length === 0) {
      await this.writeSnapshot(snapshotStore(seedStore));
      return seedStore;
    }

    const store = seedStore;
    for (const bucket of MAP_BUCKETS) store[bucket].clear();
    for (const bucket of ARRAY_BUCKETS) store[bucket].splice(0);
    records.sort((a, b) => a.bucket.localeCompare(b.bucket) || a.order - b.order);
    for (const record of records) {
      if (MAP_BUCKETS.includes(record.bucket)) {
        store[record.bucket].set(record.key, record.value);
      } else if (ARRAY_BUCKETS.includes(record.bucket)) {
        store[record.bucket].push(record.value);
      } else {
        throw new Error(`Unknown persisted state bucket: ${record.bucket}`);
      }
    }

    store.usersByUsername.clear();
    for (const [userId, user] of store.users) {
      store.usersByUsername.set(user.username, userId);
    }
    store.sessions.clear();
    return store;
  }

  scheduleSave(store) {
    const records = snapshotStore(store);
    const write = this.pendingWrite.then(async () => {
      await this.writeSnapshot(records);
      this.lastWriteError = null;
    });
    this.pendingWrite = write.catch((error) => {
      this.lastWriteError = error;
      console.error('Failed to persist Bignay Alert state to MongoDB:', error);
    });
    return this.pendingWrite;
  }

  async flushAndClose(store) {
    try {
      await this.scheduleSave(store);
      await this.pendingWrite;
      if (this.lastWriteError) throw this.lastWriteError;
    } finally {
      await this.client.close();
    }
  }

  async close() {
    await this.client.close();
  }

  async writeSnapshot(records) {
    if (!this.collection) throw new Error('MongoDB persistence is not initialized.');
    if (records.length > 0) {
      await this.collection.bulkWrite(
        records.map((record) => ({
          replaceOne: {
            filter: { _id: record._id },
            replacement: record,
            upsert: true,
          },
        })),
        { ordered: false },
      );
      await this.collection.deleteMany({ _id: { $nin: records.map((record) => record._id) } });
    } else {
      await this.collection.deleteMany({});
    }
  }
}
