'use strict';

const fs = require('fs');
const path = require('path');
const Sequelize = require('sequelize');
const process = require('process');
const basename = path.basename(__filename);
const env = process.env.NODE_ENV || 'development';
const raw = require(__dirname + '/../config/config.json')[env] || {};
const { mysqlAuthOptions } = require('../config/mysqlAuth');
// Prefer .env (DB*) over config.json so production never boots with null DB
const config = {
  ...raw,
  host: process.env.DBHOST || raw.host,
  username: process.env.DBUSER || raw.username,
  password: process.env.DBPASS ?? raw.password,
  database: process.env.DBNAME || raw.database,
  dialect: raw.dialect || 'mysql',
  dialectOptions: {
    ...(raw.dialectOptions || {}),
    ...mysqlAuthOptions,
  },
};
const db = {};

let sequelize;
if (config.use_env_variable && process.env[config.use_env_variable]) {
  sequelize = new Sequelize(process.env[config.use_env_variable], config);
} else {
  sequelize = new Sequelize(config.database, config.username, config.password, config);
}

fs
  .readdirSync(__dirname)
  .filter(file => {
    return (
      file.indexOf('.') !== 0 &&
      file !== basename &&
      file.slice(-3) === '.js' &&
      file.indexOf('.test.js') === -1
    );
  })
  .forEach(file => {
    const model = require(path.join(__dirname, file))(sequelize, Sequelize.DataTypes);
    db[model.name] = model;
  });

Object.keys(db).forEach(modelName => {
  if (db[modelName].associate) {
    db[modelName].associate(db);
  }
});

db.sequelize = sequelize;
db.Sequelize = Sequelize;

module.exports = db;
