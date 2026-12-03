source 'https://rubygems.org'

# Bundler 4 and Active Support 8 both need Ruby 3.2+.
ruby ">= 3.2.0"

gem 'cocoapods'
gem 'pry'

# Ruby 3.4+ removed these from the standard library.
gem 'bigdecimal'
gem 'logger'
gem 'benchmark'
gem 'mutex_m'

# Active Support DoS, GHSA-8474-xrp6-wh69 / CVE-2026-126080: fixed only in 8.0.5.2 and 8.1.4.1
# (Rails 7.2 is out of support). cocoapods-core 1.17.0 caps it at < 8; the upstream fix,
# CocoaPods/Core#790, raises the cap to < 8.1. Until a CocoaPods release includes it, take the
# patched 8.0 line here (8.1 is untested with CocoaPods). Needs Bundler 4.1+ (`override`).
# Drop this once cocoapods-core allows it.
override 'activesupport', version: '~> 8.0.5.2'
