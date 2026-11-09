const express = require('express');

const sourceRoutes = require('./routes/source.routes');
const errorHandler = require('./middleware/errorHandler');

const app = express();

app.use(express.json());

app.use('/api/sources', sourceRoutes);

// Error handling middleware
app.use(errorHandler);

module.exports = app;
