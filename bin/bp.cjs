#!/usr/bin/env node
// veewpot localhost:3000 --devices iphone,ipad   |   veewpot 3000   |   veewpot ./site
const { spawn } = require('child_process')
const path = require('path')
const fs = require('fs')
const electron = require('electron')

const args = process.argv.slice(2).map((a) => (!a.startsWith('-') && !/^\d+$/.test(a) && fs.existsSync(a) ? path.resolve(a) : a))
if (args.includes('-h') || args.includes('--help')) {
  console.log('Usage: veewpot [url | port | folder] [--devices iphone,ipad,desktop]')
  process.exit(0)
}
spawn(electron, [path.join(__dirname, '..'), ...args], { detached: true, stdio: 'ignore' }).unref()
