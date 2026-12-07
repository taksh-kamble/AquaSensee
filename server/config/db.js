const mongoose = require('mongoose');

let listenersRegistered = false;
let isIntentionalDisconnect = false;

function registerConnectionListeners() {
  if (listenersRegistered) {
    return;
  }

  mongoose.connection.on('error', (err) => {
    console.error('MongoDB connection error:', err.message);
  });

  mongoose.connection.on('disconnected', () => {
    if (!isIntentionalDisconnect) {
      console.warn('MongoDB disconnected unexpectedly');
    }
  });

  listenersRegistered = true;
}

async function connectDB(uri = process.env.MONGODB_URI) {
  if (!uri) {
    throw new Error('MONGODB_URI is not configured in environment variables');
  }

  registerConnectionListeners();

  if (mongoose.connection.readyState === 1) {
    isIntentionalDisconnect = false;
    return mongoose.connection;
  }

  isIntentionalDisconnect = false;
  await mongoose.connect(uri);
  return mongoose.connection;
}

async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    isIntentionalDisconnect = true;
    try {
      await mongoose.disconnect();
    } finally {
      isIntentionalDisconnect = false;
    }
  }
}

module.exports = {
  connectDB,
  disconnectDB,
};
