// Loaded into a test's Pi before it runs: every name under example.com is this machine.

const dns = require("node:dns");

const { lookup } = dns;

dns.lookup = (hostname, options, callback) => {
	const ours = hostname.endsWith(".example.com");
	return typeof options === "function"
		? lookup(ours ? "127.0.0.1" : hostname, options)
		: lookup(ours ? "127.0.0.1" : hostname, options, callback);
};
