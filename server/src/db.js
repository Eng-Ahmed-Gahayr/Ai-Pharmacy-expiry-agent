const mongoose = require('mongoose');
const { getConfig } = require('./config');

const GLOBAL_KEY = '__pharmacyMongoConnectionCache';

function getCache() {
  if (!globalThis[GLOBAL_KEY]) {
    globalThis[GLOBAL_KEY] = { conn: null, promise: null, uri: null };
  }
  return globalThis[GLOBAL_KEY];
}

// Reuses the open Mongoose connection across warm serverless invocations.
async function connectDb(overrideUri) {
  const uri = overrideUri || getConfig().mongoUri;
  const cache = getCache();
  const state = mongoose.connection.readyState;

  if (cache.conn && cache.uri === uri && state === 1) {
    return cache.conn;
  }

  if (!cache.promise || cache.uri !== uri || state === 0 || state === 3) {
    cache.uri = uri;
    cache.conn = null;
    cache.promise = mongoose
      .connect(uri, {
        maxPoolSize: 5,
        serverSelectionTimeoutMS: 10000,
        bufferCommands: false,
      })
      .then(m => {
        cache.conn = m;
        return m;
      })
      .catch(err => {
        cache.promise = null;
        cache.conn = null;
        throw err;
      });
  }

  return cache.promise;
}

module.exports = { connectDb };
