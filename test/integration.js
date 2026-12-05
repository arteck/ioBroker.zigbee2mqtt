const path = require('path');
const { tests } = require('@iobroker/testing');

// Run integration tests - See https://github.com/ioBroker/testing for a detailed explanation and further options
tests.integration(path.join(__dirname, '..'), {
    // The test framework relies on the controller's install script to initialize its configuration.
    controllerVersion: '7.2.5',
});
