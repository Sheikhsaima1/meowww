'use strict';

var { handleApi } = require('../server/index');

module.exports = function (req, res) {
  return handleApi(req, res);
};
