
const mongoose = require("mongoose");

const connectDatabase = async () => {
  await mongoose.connect(process.env.MONGODB_URI);

  console.log("MongoDB connected successfully");
  console.log(`Database name: ${mongoose.connection.name}`);
  console.log(`Database host: ${mongoose.connection.host}`);
};

module.exports = connectDatabase;
