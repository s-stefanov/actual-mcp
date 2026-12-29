# Changelog

## [1.16.1](https://github.com/s-stefanov/actual-mcp/compare/v1.16.0...v1.16.1) (2026-12-29)


### Bug Fixes

* accept only local connections in HTTP mode without a bearer token ([GHSA-q758-9356-h2jx](https://github.com/s-stefanov/actual-mcp/security/advisories/GHSA-q758-9356-h2jx)) ([699ef86](https://github.com/s-stefanov/actual-mcp/commit/699ef86a68d2e99c64aa312f069d7976d7e7d610))
* download the budget by its sync ID when ACTUAL_BUDGET_SYNC_ID is not set ([#296](https://github.com/s-stefanov/actual-mcp/issues/296)) ([0e39f00](https://github.com/s-stefanov/actual-mcp/commit/0e39f004b04fca3bb1b5f3e489bd650c2af4d427))

## [1.16.0](https://github.com/s-stefanov/actual-mcp/compare/v1.15.1...v1.16.0) (2026-12-25)


### Features

* add health endpoint ([#279](https://github.com/s-stefanov/actual-mcp/issues/279)) ([c5338b4](https://github.com/s-stefanov/actual-mcp/commit/c5338b4bab08e4892e5940fb567c37f6d6b1e231))
* add query tool ([#290](https://github.com/s-stefanov/actual-mcp/issues/290)) ([5e02b48](https://github.com/s-stefanov/actual-mcp/commit/5e02b48cd93a107aee84806a310bc4f4e33192d2))
* filter get-transactions in the database ([#291](https://github.com/s-stefanov/actual-mcp/issues/291)) ([44a8f8c](https://github.com/s-stefanov/actual-mcp/commit/44a8f8c5833075188bbd843dae52a69c7fca7716))
* **get-transactions:** match categoryName exactly instead of partially ([#291](https://github.com/s-stefanov/actual-mcp/issues/291)) ([44a8f8c](https://github.com/s-stefanov/actual-mcp/commit/44a8f8c5833075188bbd843dae52a69c7fca7716))
* **get-transactions:** return 100 transactions per page by default, with limit and offset for more ([#291](https://github.com/s-stefanov/actual-mcp/issues/291)) ([44a8f8c](https://github.com/s-stefanov/actual-mcp/commit/44a8f8c5833075188bbd843dae52a69c7fca7716))
* **get-transactions:** search all history when no dates are given, instead of the last 3 months ([#291](https://github.com/s-stefanov/actual-mcp/issues/291)) ([44a8f8c](https://github.com/s-stefanov/actual-mcp/commit/44a8f8c5833075188bbd843dae52a69c7fca7716))


### Bug Fixes

* **cash-flow:** leave out transfers inside split transactions ([cd57b65](https://github.com/s-stefanov/actual-mcp/commit/cd57b65bb195ec152b75ac5fda713f505a8531f8))
* **category-trends:** count split transactions and net refunds against spending ([cd57b65](https://github.com/s-stefanov/actual-mcp/commit/cd57b65bb195ec152b75ac5fda713f505a8531f8))
* count uncategorized and split transactions in spending-by-category ([#288](https://github.com/s-stefanov/actual-mcp/issues/288)) ([8f0eb1e](https://github.com/s-stefanov/actual-mcp/commit/8f0eb1ed6d1609cfd1eec1e58be94a61290312d7))
* **create-category:** inherit is_income from the category group ([#282](https://github.com/s-stefanov/actual-mcp/issues/282)) ([c68495c](https://github.com/s-stefanov/actual-mcp/commit/c68495ca75d8efe1dcf346a7386fb82b0738fb3b))
* **deps:** update dependency @actual-app/api to v26.12.0 ([#272](https://github.com/s-stefanov/actual-mcp/issues/272)) ([922b3f2](https://github.com/s-stefanov/actual-mcp/commit/922b3f21880fcfb7ec99d66d222b214b0208feb3))
* format amounts with the budget's currency and number format ([#280](https://github.com/s-stefanov/actual-mcp/issues/280)) ([27f5c7d](https://github.com/s-stefanov/actual-mcp/commit/27f5c7d9af4a658824fb87bb19836368cbf1aeb9))
* **get-transactions:** show amount filters in the budget's currency ([cd57b65](https://github.com/s-stefanov/actual-mcp/commit/cd57b65bb195ec152b75ac5fda713f505a8531f8))
* include details when a thrown object has no message ([#289](https://github.com/s-stefanov/actual-mcp/issues/289)) ([2e8536a](https://github.com/s-stefanov/actual-mcp/commit/2e8536a7b550299b8f484c9b662d9a08868039fa))
* label split parents as (Split) in get-transactions ([#267](https://github.com/s-stefanov/actual-mcp/issues/267)) ([36266e9](https://github.com/s-stefanov/actual-mcp/commit/36266e9daf46e2b273fed157ef8bdb0ab3deff55))
* load the local budget when no server URL is set ([#285](https://github.com/s-stefanov/actual-mcp/issues/285)) ([ef8de02](https://github.com/s-stefanov/actual-mcp/commit/ef8de0223db4568383e937a904ce0f8b93a2cd9e))
* redirect stdout-bound console logs to stderr in stdio mode ([#180](https://github.com/s-stefanov/actual-mcp/issues/180)) ([90909f3](https://github.com/s-stefanov/actual-mcp/commit/90909f3d4a99349118c5e0e01e3c38c65a62a817))
* **resources:** show payee and category names in account transactions ([cd57b65](https://github.com/s-stefanov/actual-mcp/commit/cd57b65bb195ec152b75ac5fda713f505a8531f8))
* **spending-by-payee:** leave out transfers inside split transactions ([cd57b65](https://github.com/s-stefanov/actual-mcp/commit/cd57b65bb195ec152b75ac5fda713f505a8531f8))

## [1.15.1](https://github.com/s-stefanov/actual-mcp/compare/v1.15.0...v1.15.1) (2026-10-19)


### Bug Fixes

* accept a stringified "null" rule stage ([#245](https://github.com/s-stefanov/actual-mcp/issues/245)) ([5d9425c](https://github.com/s-stefanov/actual-mcp/commit/5d9425c8dee391e85e505d44ee8c92552c685fbe)), closes [#213](https://github.com/s-stefanov/actual-mcp/issues/213)
* **deps:** update dependency express to v5.3.0 ([#264](https://github.com/s-stefanov/actual-mcp/issues/264)) ([715fbb9](https://github.com/s-stefanov/actual-mcp/commit/715fbb94e922f85de3cec33368b6a899924b1919))
* **deps:** update dependency zod to v4.6.7 ([#237](https://github.com/s-stefanov/actual-mcp/issues/237)) ([b83e1bb](https://github.com/s-stefanov/actual-mcp/commit/b83e1bbfbf1eae6051dabefdbc1937ba75f6b214))
* **docker:** compile better-sqlite3 in builder and wait for npm before MCP registry publish ([#259](https://github.com/s-stefanov/actual-mcp/issues/259)) ([946b1eb](https://github.com/s-stefanov/actual-mcp/commit/946b1eb649b21aa789604c0e1151a04a2b49ac6d))

## [1.15.0](https://github.com/s-stefanov/actual-mcp/compare/v1.14.0...v1.15.0) (2026-10-15)


### Features

* add merge-payees tool ([#253](https://github.com/s-stefanov/actual-mcp/issues/253)) ([a6588e4](https://github.com/s-stefanov/actual-mcp/commit/a6588e4c669cc9e22731f01368bfe84bc0fb4ebc))
* support session token auth for OpenID-enforced Actual servers ([#255](https://github.com/s-stefanov/actual-mcp/issues/255)) ([f9014d0](https://github.com/s-stefanov/actual-mcp/commit/f9014d0f88bd7d19f81a9d7d4f5424b4cf809196))


### Bug Fixes

* count ordinary transactions in monthly-summary ([#252](https://github.com/s-stefanov/actual-mcp/issues/252)) ([6589dd6](https://github.com/s-stefanov/actual-mcp/commit/6589dd6aeefe50759e9459e85e8447b19fad3553))
* **deps:** bump @actual-app/api and core to 26.10.0 ([#254](https://github.com/s-stefanov/actual-mcp/issues/254)) ([b10cbe6](https://github.com/s-stefanov/actual-mcp/commit/b10cbe6a970f54ac9c11889f8a8cf4de0d38971e))
* **e2e:** expect cross-account search when get-transactions omits accountId ([#258](https://github.com/s-stefanov/actual-mcp/issues/258)) ([6418ada](https://github.com/s-stefanov/actual-mcp/commit/6418ada7e852eb64ede7227f17ed087ec3655036))
* **e2e:** pin actual-server image to 26.10.0 to match @actual-app/api ([#257](https://github.com/s-stefanov/actual-mcp/issues/257)) ([26d3e18](https://github.com/s-stefanov/actual-mcp/commit/26d3e18e745e40533e9628ab75563eac2837ee85))

## [1.14.0](https://github.com/s-stefanov/actual-mcp/compare/v1.13.0...v1.14.0) (2026-09-14)


### Features

* Fix report correctness: balances, income classification, refunds, dates ([#235](https://github.com/s-stefanov/actual-mcp/issues/235)) ([e110cc6](https://github.com/s-stefanov/actual-mcp/commit/e110cc6d49069e24e1089f91b8ccb01eeb6b21ab))
* Own the Actual connection lifecycle end-to-end ([#234](https://github.com/s-stefanov/actual-mcp/issues/234)) ([73432ba](https://github.com/s-stefanov/actual-mcp/commit/73432ba19c7a1c4b97698914c3fdd31f08047331))


### Bug Fixes

* **deps:** update dependency zod to v4.6.4 ([#217](https://github.com/s-stefanov/actual-mcp/issues/217)) ([052e3fe](https://github.com/s-stefanov/actual-mcp/commit/052e3feb49685873a0d42c0203b416388f09bf9a))
* keep release-please tags as v&lt;version&gt; ([#231](https://github.com/s-stefanov/actual-mcp/issues/231)) ([42e66ca](https://github.com/s-stefanov/actual-mcp/commit/42e66ca57c1ebee75a3805ff4e1a0bfb0f26c890))
* remove duplicate npm ci --omit=dev layer in release image ([#233](https://github.com/s-stefanov/actual-mcp/issues/233)) ([92335cd](https://github.com/s-stefanov/actual-mcp/commit/92335cd746213fc4bb70fadfb66601dd13a13d23))

## [1.13.0](https://github.com/s-stefanov/actual-mcp/compare/v1.12.1...v1.13.0) (2026-09-12)


### Features

* add budget endpoints (getBudgetMonths, getBudgetMonth, setBudgetAmount, setBudgetCarryover, holdBudgetForNextMonth, resetBudgetHold) ([#215](https://github.com/s-stefanov/actual-mcp/issues/215)) ([98e40a5](https://github.com/s-stefanov/actual-mcp/commit/98e40a5ca238f840066e78815b341779444a8752))
* add create-transaction tool ([#72](https://github.com/s-stefanov/actual-mcp/issues/72)) ([f8cd573](https://github.com/s-stefanov/actual-mcp/commit/f8cd573be318536d9d3ea9730942d5fb5fb89757))
* add five analysis report tools (budget vs actual, net worth, trends, payees, cash flow) ([#210](https://github.com/s-stefanov/actual-mcp/issues/210)) ([809aade](https://github.com/s-stefanov/actual-mcp/commit/809aadedff1da7b312fec1a2655af6695a32d7e7))
* add import transactions tool ([#117](https://github.com/s-stefanov/actual-mcp/issues/117)) ([ffd7a89](https://github.com/s-stefanov/actual-mcp/commit/ffd7a89ddedd9afaf610b171d2a252858c85d62a))
* add run-bank-sync tool ([#93](https://github.com/s-stefanov/actual-mcp/issues/93)) ([61b67d7](https://github.com/s-stefanov/actual-mcp/commit/61b67d72e3789999cfe4aec78181deffffaabb99))
* Add streamable HTTP transport for Codex (Trigger Release) ([#54](https://github.com/s-stefanov/actual-mcp/issues/54)) ([ec23551](https://github.com/s-stefanov/actual-mcp/commit/ec235517ad3a1d205fc31e02bbcd0800cb9b92ef))
* Add Vitest unit testing framework for src/core module ([#14](https://github.com/s-stefanov/actual-mcp/issues/14)) ([80d3d80](https://github.com/s-stefanov/actual-mcp/commit/80d3d8028fec938ed06f03b60b234be19b3881d1))
* Connect to actual budget server that has different encryption key ([#33](https://github.com/s-stefanov/actual-mcp/issues/33)) ([f828ad4](https://github.com/s-stefanov/actual-mcp/commit/f828ad4f56e73416ec82f5c55efd98bea315c196)), closes [#28](https://github.com/s-stefanov/actual-mcp/issues/28)
* create PR checks ([#16](https://github.com/s-stefanov/actual-mcp/issues/16)) ([b60ea97](https://github.com/s-stefanov/actual-mcp/commit/b60ea973ddffc9b93a32679beb61d616decb0455))
* Enhance transaction handling with enriched data and improved input parsing ([#39](https://github.com/s-stefanov/actual-mcp/issues/39)) ([74f1270](https://github.com/s-stefanov/actual-mcp/commit/74f12709ee9efef7840dec15bd1c1424cb09f5f2))
* ESLint Introduction. Typings and fixes ([#15](https://github.com/s-stefanov/actual-mcp/issues/15)) ([8f33ad8](https://github.com/s-stefanov/actual-mcp/commit/8f33ad88c91ab3636fa95a53337cc8cc952a5773))
* expose split subtransaction ids via get-transactions ([#220](https://github.com/s-stefanov/actual-mcp/issues/220)) ([7de2ef2](https://github.com/s-stefanov/actual-mcp/commit/7de2ef2866d40b1456e0867b2f7eac0d64ac214c))
* Fix balance cutoff, timezone bugs, and update documentation, upgrade actual budget's api library ([#167](https://github.com/s-stefanov/actual-mcp/issues/167)) ([54bc75a](https://github.com/s-stefanov/actual-mcp/commit/54bc75a4780ecfeaa0faefed06affb7fbdb5e407))
* Fix monthly summary with transfers calculations ([#41](https://github.com/s-stefanov/actual-mcp/issues/41)) ([af59c41](https://github.com/s-stefanov/actual-mcp/commit/af59c41d43ea3e85b10e475becc3f62273e8ebd0))
* fixes applied for version 26.2 ([#105](https://github.com/s-stefanov/actual-mcp/issues/105)) ([de2c184](https://github.com/s-stefanov/actual-mcp/commit/de2c1841daacaf85c26dad16cdbd424fba2413cb))
* force release trigger ([#227](https://github.com/s-stefanov/actual-mcp/issues/227)) ([d7395e3](https://github.com/s-stefanov/actual-mcp/commit/d7395e33a4838c560edaf87aaa51375a0b54be57))
* get accounts tool ([#6](https://github.com/s-stefanov/actual-mcp/issues/6)) ([9008dbe](https://github.com/s-stefanov/actual-mcp/commit/9008dbe8a94e83b822f28a1c0190f281882b7fcc))
* **get-transactions:** expose transfer_id in markdown output ([#169](https://github.com/s-stefanov/actual-mcp/issues/169)) ([ff1b276](https://github.com/s-stefanov/actual-mcp/commit/ff1b2765b9f5614c236af55454bc201292d58645)), closes [#168](https://github.com/s-stefanov/actual-mcp/issues/168)
* github pipelines ([#9](https://github.com/s-stefanov/actual-mcp/issues/9)) ([e9ae9ff](https://github.com/s-stefanov/actual-mcp/commit/e9ae9ff2a53c19ba9065804c64fb257bfbc3a8f7))
* manage saved custom reports and dashboards ([#211](https://github.com/s-stefanov/actual-mcp/issues/211)) ([f46180f](https://github.com/s-stefanov/actual-mcp/commit/f46180fd35cffd752a915444a3cb89eea6eaa2a4))
* multibuild for arm and amd ([#126](https://github.com/s-stefanov/actual-mcp/issues/126)) ([63b0941](https://github.com/s-stefanov/actual-mcp/commit/63b0941923b73ddd52581badd8adbdfbd46d3da7))
* New tools for categories, payees, and rules ([#18](https://github.com/s-stefanov/actual-mcp/issues/18)) ([fa9bbd2](https://github.com/s-stefanov/actual-mcp/commit/fa9bbd2752e2a04ef5cc82e752100f02b0af63f3))
* publish actual-mcp to the MCP Registry (stdio + streamable-http) ([#222](https://github.com/s-stefanov/actual-mcp/issues/222)) ([5761bc1](https://github.com/s-stefanov/actual-mcp/commit/5761bc19b4feefcb2178a16d98961e1f4ba7ec34))
* Refactoring of tools & types ([#5](https://github.com/s-stefanov/actual-mcp/issues/5)) ([af9d185](https://github.com/s-stefanov/actual-mcp/commit/af9d1850ca76315185f36331f758597f510a4528))
* Return id in get-transactions ([#34](https://github.com/s-stefanov/actual-mcp/issues/34)) ([e15bb33](https://github.com/s-stefanov/actual-mcp/commit/e15bb33866106954a904f9ce1ebccf76983c95ea)), closes [#32](https://github.com/s-stefanov/actual-mcp/issues/32)
* Stabilize API Init/Shutdown and Fix Tool-Call Rejection & Stdio Corruption ([#96](https://github.com/s-stefanov/actual-mcp/issues/96)) ([2e16cfa](https://github.com/s-stefanov/actual-mcp/commit/2e16cfa956b7999e7dc49fac0702eca3343fa1cc))
* Update Actual to 25.10.0 ([#35](https://github.com/s-stefanov/actual-mcp/issues/35)) ([1bd89ea](https://github.com/s-stefanov/actual-mcp/commit/1bd89ea4dd3fb72e8641f8eff018f41b3d8db6a7))
* update actual to 26.3 ([#124](https://github.com/s-stefanov/actual-mcp/issues/124)) ([5003cdb](https://github.com/s-stefanov/actual-mcp/commit/5003cdb55d464adb0dcfddbdd4a9178604c2fc74))
* update mcp to latest and zod to 4 ([#127](https://github.com/s-stefanov/actual-mcp/issues/127)) ([1472ef2](https://github.com/s-stefanov/actual-mcp/commit/1472ef2499599833294d00cd3718ac222a7f5eaa))


### Bug Fixes

* bump @actual-app/api and @actual-app/core to 26.7.0 ([#191](https://github.com/s-stefanov/actual-mcp/issues/191)) ([0728637](https://github.com/s-stefanov/actual-mcp/commit/0728637bdcd13bc6315adf34b10917a70bd4d8b4))
* bump @actual-app/api and @actual-app/core to 26.9.0 ([#214](https://github.com/s-stefanov/actual-mcp/issues/214)) ([9ba1f7f](https://github.com/s-stefanov/actual-mcp/commit/9ba1f7fcdc4a5372a7a7bc5b93ce77400507639d))
* correct repo url in README.md ([#42](https://github.com/s-stefanov/actual-mcp/issues/42)) ([41b4070](https://github.com/s-stefanov/actual-mcp/commit/41b4070e4c44394a15b15947a3b799de0d7e8ef4))
* create counterpart transaction for transfers by enabling runTransfers ([#139](https://github.com/s-stefanov/actual-mcp/issues/139)) ([8a1661b](https://github.com/s-stefanov/actual-mcp/commit/8a1661b31dc146bc21a24ebc5740e9b44fa496d2))
* deployment ([1c57a9d](https://github.com/s-stefanov/actual-mcp/commit/1c57a9d980bbf5724121763372a30a202e961273))
* deployment steps ([66a0311](https://github.com/s-stefanov/actual-mcp/commit/66a0311dccfa8f1cdb47052c74e21f070c0e7863))
* **deps:** update dependency @actual-app/api to v26.8.1 ([#200](https://github.com/s-stefanov/actual-mcp/issues/200)) ([b0c6071](https://github.com/s-stefanov/actual-mcp/commit/b0c6071d651688ce51e96b8eb932c69ce04d3f5b))
* **deps:** update dependency @actual-app/core to v26.8.1 ([#202](https://github.com/s-stefanov/actual-mcp/issues/202)) ([1c4ee17](https://github.com/s-stefanov/actual-mcp/commit/1c4ee17da9af6995d2f7dac6a949c87b5ab9cb4f))
* **deps:** update dependency @modelcontextprotocol/sdk to v1.30.0 ([#145](https://github.com/s-stefanov/actual-mcp/issues/145)) ([ccdcfd3](https://github.com/s-stefanov/actual-mcp/commit/ccdcfd3479a6731f7c9127891f0d26a687858feb))
* **deps:** update dependency dotenv to v17 ([#87](https://github.com/s-stefanov/actual-mcp/issues/87)) ([8be16d9](https://github.com/s-stefanov/actual-mcp/commit/8be16d9bf4e2308e4073a150bdab03f5c6a418ba))
* **deps:** update dependency dotenv to v17.3.1 ([#121](https://github.com/s-stefanov/actual-mcp/issues/121)) ([5cc4f57](https://github.com/s-stefanov/actual-mcp/commit/5cc4f5743c7005ef1944accfeb371c69fc00df9d))
* **deps:** update dependency dotenv to v17.4.2 ([#147](https://github.com/s-stefanov/actual-mcp/issues/147)) ([f3932fb](https://github.com/s-stefanov/actual-mcp/commit/f3932fb30bd9ff45d22da271e595d03c5cec2319))
* **deps:** update dependency express to v5.2.1 ([#78](https://github.com/s-stefanov/actual-mcp/issues/78)) ([c1e0093](https://github.com/s-stefanov/actual-mcp/commit/c1e0093ced6814488e3d4b732127cb757d7d550c))
* **deps:** update dependency vite-tsconfig-paths to v6 ([#80](https://github.com/s-stefanov/actual-mcp/issues/80)) ([cc4ce34](https://github.com/s-stefanov/actual-mcp/commit/cc4ce340644c18ebde516d9fe83e4c8347d7630a))
* **deps:** update dependency zod to v4.4.3 ([#178](https://github.com/s-stefanov/actual-mcp/issues/178)) ([69d9413](https://github.com/s-stefanov/actual-mcp/commit/69d9413342acbecd1f6ab748300337418ec8ac6d))
* **deps:** update dependency zod-to-json-schema to v3.25.0 ([#69](https://github.com/s-stefanov/actual-mcp/issues/69)) ([ecff8ee](https://github.com/s-stefanov/actual-mcp/commit/ecff8eec0d9ce79cb9a769bc559603d3e972b57d))
* **deps:** update dependency zod-to-json-schema to v3.25.1 ([#90](https://github.com/s-stefanov/actual-mcp/issues/90)) ([676a379](https://github.com/s-stefanov/actual-mcp/commit/676a379e93a0da23a9b9a9f752bfba34a4f1f2ea))
* **deps:** update dependency zod-to-json-schema to v3.25.2 ([#144](https://github.com/s-stefanov/actual-mcp/issues/144)) ([fb62f91](https://github.com/s-stefanov/actual-mcp/commit/fb62f91857a3ab42fc488f4ddf4198389b61788d))
* **deps:** update dependency zod-to-json-schema to v3.25.2 ([#155](https://github.com/s-stefanov/actual-mcp/issues/155)) ([f4a3e90](https://github.com/s-stefanov/actual-mcp/commit/f4a3e90666605ce95fef3c392e8f459e695c0ab4))
* **deps:** update github artifact actions ([#83](https://github.com/s-stefanov/actual-mcp/issues/83)) ([46fae56](https://github.com/s-stefanov/actual-mcp/commit/46fae56516b90ca1cdb74f8f2c353a60c44b2270))
* **deps:** update vitest monorepo to v4 ([#84](https://github.com/s-stefanov/actual-mcp/issues/84)) ([426e3e1](https://github.com/s-stefanov/actual-mcp/commit/426e3e147f883f4cb31e5c264e08e393022cc481))
* docker publish to proper username ([#29](https://github.com/s-stefanov/actual-mcp/issues/29)) ([fa15085](https://github.com/s-stefanov/actual-mcp/commit/fa150857d528c730b5f6ad20a33ede230e886635))
* docker run with pre-compiled binaries ([#4](https://github.com/s-stefanov/actual-mcp/issues/4)) ([2171a0f](https://github.com/s-stefanov/actual-mcp/commit/2171a0f5ccb2cd1ecc29affb86fb9ae6e3710200))
* Handling concurrent SSE connections ([#137](https://github.com/s-stefanov/actual-mcp/issues/137)) ([8e9927a](https://github.com/s-stefanov/actual-mcp/commit/8e9927ae702d7b5d8c95035382d27f3ee2d35c29))
* prevent infinite recursion in streamableTransport.onclose ([#171](https://github.com/s-stefanov/actual-mcp/issues/171)) ([19d94ad](https://github.com/s-stefanov/actual-mcp/commit/19d94ad71386c5748cf457f1b94bbe0d0d614f8f)), closes [#170](https://github.com/s-stefanov/actual-mcp/issues/170)
* re-sync with the server instead of serving the startup snapshot ([#193](https://github.com/s-stefanov/actual-mcp/issues/193)) ([0ca295c](https://github.com/s-stefanov/actual-mcp/commit/0ca295cb5f791f2b26e1bb9f9a01379e6945c80d))
* server.json bumb version ([#229](https://github.com/s-stefanov/actual-mcp/issues/229)) ([a199626](https://github.com/s-stefanov/actual-mcp/commit/a199626445a4a6a8a614a8dc1aa75440b15f4bc2))
* stop update-transaction payee_name from crashing the server ([#204](https://github.com/s-stefanov/actual-mcp/issues/204)) ([d4aca92](https://github.com/s-stefanov/actual-mcp/commit/d4aca924e09731e3106d6f9e7e31fb621afe2a02))
* support transfers originating from a split's subtransaction ([#219](https://github.com/s-stefanov/actual-mcp/issues/219)) ([bb18492](https://github.com/s-stefanov/actual-mcp/commit/bb184921a84b081755fa2ac748cfd57a6e5587b9))
* update actual version to latest ([f4b18e1](https://github.com/s-stefanov/actual-mcp/commit/f4b18e13329bbf78ef498e1e200ea51dae3f9d88))
* update response type of accounts tool. test return is correct ([3dbe79a](https://github.com/s-stefanov/actual-mcp/commit/3dbe79a665a26acea6133812f36bf8a41ac60eae))
* use constant-time comparison for bearer token validation ([#194](https://github.com/s-stefanov/actual-mcp/issues/194)) ([d761cea](https://github.com/s-stefanov/actual-mcp/commit/d761cead6b322549d26012b1cc662a03acf50f53))
* use valid JSON Schema 2020-12 for rule value types ([#26](https://github.com/s-stefanov/actual-mcp/issues/26)) ([6ee4c7e](https://github.com/s-stefanov/actual-mcp/commit/6ee4c7e4c72e3b341a0acc261ffe231781acdbdf))

## [1.12.1](https://github.com/s-stefanov/actual-mcp/compare/v1.12.0...v1.12.1) (2026-08-11)


### Bug Fixes

* **deps:** update dependency @actual-app/api to v26.8.1 ([#200](https://github.com/s-stefanov/actual-mcp/issues/200)) ([b0c6071](https://github.com/s-stefanov/actual-mcp/commit/b0c6071d651688ce51e96b8eb932c69ce04d3f5b))
* **deps:** update dependency @actual-app/core to v26.8.1 ([#202](https://github.com/s-stefanov/actual-mcp/issues/202)) ([1c4ee17](https://github.com/s-stefanov/actual-mcp/commit/1c4ee17da9af6995d2f7dac6a949c87b5ab9cb4f))
* **deps:** update dependency zod to v4.4.3 ([#178](https://github.com/s-stefanov/actual-mcp/issues/178)) ([69d9413](https://github.com/s-stefanov/actual-mcp/commit/69d9413342acbecd1f6ab748300337418ec8ac6d))
* re-sync with the server instead of serving the startup snapshot ([#193](https://github.com/s-stefanov/actual-mcp/issues/193)) ([0ca295c](https://github.com/s-stefanov/actual-mcp/commit/0ca295cb5f791f2b26e1bb9f9a01379e6945c80d))
* stop update-transaction payee_name from crashing the server ([#204](https://github.com/s-stefanov/actual-mcp/issues/204)) ([d4aca92](https://github.com/s-stefanov/actual-mcp/commit/d4aca924e09731e3106d6f9e7e31fb621afe2a02))
* use constant-time comparison for bearer token validation ([#194](https://github.com/s-stefanov/actual-mcp/issues/194)) ([d761cea](https://github.com/s-stefanov/actual-mcp/commit/d761cead6b322549d26012b1cc662a03acf50f53))

## [1.12.0](https://github.com/s-stefanov/actual-mcp/compare/v1.11.3...v1.12.0) (2026-07-27)


### Features

* Fix balance cutoff, timezone bugs, and update documentation, upgrade actual budget's api library ([#167](https://github.com/s-stefanov/actual-mcp/issues/167)) ([54bc75a](https://github.com/s-stefanov/actual-mcp/commit/54bc75a4780ecfeaa0faefed06affb7fbdb5e407))
* **get-transactions:** expose transfer_id in markdown output ([#169](https://github.com/s-stefanov/actual-mcp/issues/169)) ([ff1b276](https://github.com/s-stefanov/actual-mcp/commit/ff1b2765b9f5614c236af55454bc201292d58645)), closes [#168](https://github.com/s-stefanov/actual-mcp/issues/168)


### Bug Fixes

* bump @actual-app/api and @actual-app/core to 26.7.0 ([#191](https://github.com/s-stefanov/actual-mcp/issues/191)) ([0728637](https://github.com/s-stefanov/actual-mcp/commit/0728637bdcd13bc6315adf34b10917a70bd4d8b4))
* **deps:** update dependency dotenv to v17.4.2 ([#147](https://github.com/s-stefanov/actual-mcp/issues/147)) ([f3932fb](https://github.com/s-stefanov/actual-mcp/commit/f3932fb30bd9ff45d22da271e595d03c5cec2319))

## [1.11.3](https://github.com/s-stefanov/actual-mcp/compare/v1.11.2...v1.11.3) (2026-06-02)


### Bug Fixes

* **deps:** update dependency zod-to-json-schema to v3.25.2 ([#155](https://github.com/s-stefanov/actual-mcp/issues/155)) ([f4a3e90](https://github.com/s-stefanov/actual-mcp/commit/f4a3e90666605ce95fef3c392e8f459e695c0ab4))
* prevent infinite recursion in streamableTransport.onclose ([#171](https://github.com/s-stefanov/actual-mcp/issues/171)) ([19d94ad](https://github.com/s-stefanov/actual-mcp/commit/19d94ad71386c5748cf457f1b94bbe0d0d614f8f)), closes [#170](https://github.com/s-stefanov/actual-mcp/issues/170)

## [1.11.2](https://github.com/s-stefanov/actual-mcp/compare/v1.11.1...v1.11.2) (2026-04-03)


### Bug Fixes

* **deps:** update dependency zod-to-json-schema to v3.25.2 ([#144](https://github.com/s-stefanov/actual-mcp/issues/144)) ([fb62f91](https://github.com/s-stefanov/actual-mcp/commit/fb62f91857a3ab42fc488f4ddf4198389b61788d))
* Handling concurrent SSE connections ([#137](https://github.com/s-stefanov/actual-mcp/issues/137)) ([8e9927a](https://github.com/s-stefanov/actual-mcp/commit/8e9927ae702d7b5d8c95035382d27f3ee2d35c29))

## [1.11.1](https://github.com/s-stefanov/actual-mcp/compare/v1.11.0...v1.11.1) (2026-03-09)


### Bug Fixes

* create counterpart transaction for transfers by enabling runTransfers ([#139](https://github.com/s-stefanov/actual-mcp/issues/139)) ([8a1661b](https://github.com/s-stefanov/actual-mcp/commit/8a1661b31dc146bc21a24ebc5740e9b44fa496d2))

## [1.11.0](https://github.com/s-stefanov/actual-mcp/compare/v1.10.0...v1.11.0) (2026-03-03)


### Features

* update mcp to latest and zod to 4 ([#127](https://github.com/s-stefanov/actual-mcp/issues/127)) ([1472ef2](https://github.com/s-stefanov/actual-mcp/commit/1472ef2499599833294d00cd3718ac222a7f5eaa))

## [1.10.0](https://github.com/s-stefanov/actual-mcp/compare/v1.9.0...v1.10.0) (2026-03-03)


### Features

* multibuild for arm and amd ([#126](https://github.com/s-stefanov/actual-mcp/issues/126)) ([63b0941](https://github.com/s-stefanov/actual-mcp/commit/63b0941923b73ddd52581badd8adbdfbd46d3da7))
* Stabilize API Init/Shutdown and Fix Tool-Call Rejection & Stdio Corruption ([#96](https://github.com/s-stefanov/actual-mcp/issues/96)) ([2e16cfa](https://github.com/s-stefanov/actual-mcp/commit/2e16cfa956b7999e7dc49fac0702eca3343fa1cc))
* update actual to 26.3 ([#124](https://github.com/s-stefanov/actual-mcp/issues/124)) ([5003cdb](https://github.com/s-stefanov/actual-mcp/commit/5003cdb55d464adb0dcfddbdd4a9178604c2fc74))


### Bug Fixes

* **deps:** update dependency dotenv to v17.3.1 ([#121](https://github.com/s-stefanov/actual-mcp/issues/121)) ([5cc4f57](https://github.com/s-stefanov/actual-mcp/commit/5cc4f5743c7005ef1944accfeb371c69fc00df9d))
* **deps:** update dependency vite-tsconfig-paths to v6 ([#80](https://github.com/s-stefanov/actual-mcp/issues/80)) ([cc4ce34](https://github.com/s-stefanov/actual-mcp/commit/cc4ce340644c18ebde516d9fe83e4c8347d7630a))
* **deps:** update github artifact actions ([#83](https://github.com/s-stefanov/actual-mcp/issues/83)) ([46fae56](https://github.com/s-stefanov/actual-mcp/commit/46fae56516b90ca1cdb74f8f2c353a60c44b2270))
* **deps:** update vitest monorepo to v4 ([#84](https://github.com/s-stefanov/actual-mcp/issues/84)) ([426e3e1](https://github.com/s-stefanov/actual-mcp/commit/426e3e147f883f4cb31e5c264e08e393022cc481))

## [1.9.0](https://github.com/s-stefanov/actual-mcp/compare/v1.8.0...v1.9.0) (2026-03-02)


### Features

* add import transactions tool ([#117](https://github.com/s-stefanov/actual-mcp/issues/117)) ([ffd7a89](https://github.com/s-stefanov/actual-mcp/commit/ffd7a89ddedd9afaf610b171d2a252858c85d62a))

## [1.8.0](https://github.com/s-stefanov/actual-mcp/compare/v1.7.0...v1.8.0) (2026-03-01)


### Features

* fixes applied for version 26.2 ([#105](https://github.com/s-stefanov/actual-mcp/issues/105)) ([de2c184](https://github.com/s-stefanov/actual-mcp/commit/de2c1841daacaf85c26dad16cdbd424fba2413cb))


### Bug Fixes

* **deps:** update dependency zod-to-json-schema to v3.25.1 ([#90](https://github.com/s-stefanov/actual-mcp/issues/90)) ([676a379](https://github.com/s-stefanov/actual-mcp/commit/676a379e93a0da23a9b9a9f752bfba34a4f1f2ea))

## [1.7.0](https://github.com/s-stefanov/actual-mcp/compare/v1.6.0...v1.7.0) (2026-01-17)


### Features

* add run-bank-sync tool ([#93](https://github.com/s-stefanov/actual-mcp/issues/93)) ([61b67d7](https://github.com/s-stefanov/actual-mcp/commit/61b67d72e3789999cfe4aec78181deffffaabb99))

## [1.6.0](https://github.com/s-stefanov/actual-mcp/compare/v1.5.0...v1.6.0) (2025-12-21)


### Features

* add create-transaction tool ([#72](https://github.com/s-stefanov/actual-mcp/issues/72)) ([f8cd573](https://github.com/s-stefanov/actual-mcp/commit/f8cd573be318536d9d3ea9730942d5fb5fb89757))


### Bug Fixes

* **deps:** update dependency dotenv to v17 ([#87](https://github.com/s-stefanov/actual-mcp/issues/87)) ([8be16d9](https://github.com/s-stefanov/actual-mcp/commit/8be16d9bf4e2308e4073a150bdab03f5c6a418ba))
* **deps:** update dependency express to v5.2.1 ([#78](https://github.com/s-stefanov/actual-mcp/issues/78)) ([c1e0093](https://github.com/s-stefanov/actual-mcp/commit/c1e0093ced6814488e3d4b732127cb757d7d550c))
* **deps:** update dependency zod-to-json-schema to v3.25.0 ([#69](https://github.com/s-stefanov/actual-mcp/issues/69)) ([ecff8ee](https://github.com/s-stefanov/actual-mcp/commit/ecff8eec0d9ce79cb9a769bc559603d3e972b57d))

## [1.5.0](https://github.com/s-stefanov/actual-mcp/compare/v1.4.0...v1.5.0) (2025-11-10)


### Features

* Add streamable HTTP transport for Codex (Trigger Release) ([#54](https://github.com/s-stefanov/actual-mcp/issues/54)) ([ec23551](https://github.com/s-stefanov/actual-mcp/commit/ec235517ad3a1d205fc31e02bbcd0800cb9b92ef))


### Bug Fixes

* correct repo url in README.md ([#42](https://github.com/s-stefanov/actual-mcp/issues/42)) ([41b4070](https://github.com/s-stefanov/actual-mcp/commit/41b4070e4c44394a15b15947a3b799de0d7e8ef4))

## [1.4.0](https://github.com/s-stefanov/actual-mcp/compare/v1.3.0...v1.4.0) (2025-10-18)


### Features

* Enhance transaction handling with enriched data and improved input parsing ([#39](https://github.com/s-stefanov/actual-mcp/issues/39)) ([74f1270](https://github.com/s-stefanov/actual-mcp/commit/74f12709ee9efef7840dec15bd1c1424cb09f5f2))
* Fix monthly summary with transfers calculations ([#41](https://github.com/s-stefanov/actual-mcp/issues/41)) ([af59c41](https://github.com/s-stefanov/actual-mcp/commit/af59c41d43ea3e85b10e475becc3f62273e8ebd0))

## [1.3.0](https://github.com/s-stefanov/actual-mcp/compare/v1.2.2...v1.3.0) (2025-10-09)


### Features

* Connect to actual budget server that has different encryption key ([#33](https://github.com/s-stefanov/actual-mcp/issues/33)) ([f828ad4](https://github.com/s-stefanov/actual-mcp/commit/f828ad4f56e73416ec82f5c55efd98bea315c196)), closes [#28](https://github.com/s-stefanov/actual-mcp/issues/28)
* Return id in get-transactions ([#34](https://github.com/s-stefanov/actual-mcp/issues/34)) ([e15bb33](https://github.com/s-stefanov/actual-mcp/commit/e15bb33866106954a904f9ce1ebccf76983c95ea)), closes [#32](https://github.com/s-stefanov/actual-mcp/issues/32)
* Update Actual to 25.10.0 ([#35](https://github.com/s-stefanov/actual-mcp/issues/35)) ([1bd89ea](https://github.com/s-stefanov/actual-mcp/commit/1bd89ea4dd3fb72e8641f8eff018f41b3d8db6a7))

## [1.2.2](https://github.com/s-stefanov/actual-mcp/compare/v1.2.1...v1.2.2) (2025-10-08)


### Bug Fixes

* docker publish to proper username ([#29](https://github.com/s-stefanov/actual-mcp/issues/29)) ([fa15085](https://github.com/s-stefanov/actual-mcp/commit/fa150857d528c730b5f6ad20a33ede230e886635))

## [1.2.1](https://github.com/s-stefanov/actual-mcp/compare/v1.2.0...v1.2.1) (2025-10-06)


### Bug Fixes

* use valid JSON Schema 2020-12 for rule value types ([#26](https://github.com/s-stefanov/actual-mcp/issues/26)) ([6ee4c7e](https://github.com/s-stefanov/actual-mcp/commit/6ee4c7e4c72e3b341a0acc261ffe231781acdbdf))

## [1.2.0](https://github.com/s-stefanov/actual-mcp/compare/v1.1.0...v1.2.0) (2025-09-05)


### Features

* New tools for categories, payees, and rules ([#18](https://github.com/s-stefanov/actual-mcp/issues/18)) ([fa9bbd2](https://github.com/s-stefanov/actual-mcp/commit/fa9bbd2752e2a04ef5cc82e752100f02b0af63f3))

## [1.1.0](https://github.com/s-stefanov/actual-mcp/compare/v1.0.2...v1.1.0) (2025-07-26)


### Features

* Add Vitest unit testing framework for src/core module ([#14](https://github.com/s-stefanov/actual-mcp/issues/14)) ([80d3d80](https://github.com/s-stefanov/actual-mcp/commit/80d3d8028fec938ed06f03b60b234be19b3881d1))
* create PR checks ([#16](https://github.com/s-stefanov/actual-mcp/issues/16)) ([b60ea97](https://github.com/s-stefanov/actual-mcp/commit/b60ea973ddffc9b93a32679beb61d616decb0455))
* ESLint Introduction. Typings and fixes ([#15](https://github.com/s-stefanov/actual-mcp/issues/15)) ([8f33ad8](https://github.com/s-stefanov/actual-mcp/commit/8f33ad88c91ab3636fa95a53337cc8cc952a5773))


### Bug Fixes

* update actual version to latest ([f4b18e1](https://github.com/s-stefanov/actual-mcp/commit/f4b18e13329bbf78ef498e1e200ea51dae3f9d88))
* update response type of accounts tool. test return is correct ([3dbe79a](https://github.com/s-stefanov/actual-mcp/commit/3dbe79a665a26acea6133812f36bf8a41ac60eae))

## [1.0.2](https://github.com/s-stefanov/actual-mcp/compare/v1.0.1...v1.0.2) (2025-07-02)


### Bug Fixes

* deployment steps ([66a0311](https://github.com/s-stefanov/actual-mcp/commit/66a0311dccfa8f1cdb47052c74e21f070c0e7863))

## [1.0.1](https://github.com/s-stefanov/actual-mcp/compare/v1.0.0...v1.0.1) (2025-07-01)


### Bug Fixes

* deployment ([1c57a9d](https://github.com/s-stefanov/actual-mcp/commit/1c57a9d980bbf5724121763372a30a202e961273))

## 1.0.0 (2025-07-01)


### Features

* get accounts tool ([#6](https://github.com/s-stefanov/actual-mcp/issues/6)) ([9008dbe](https://github.com/s-stefanov/actual-mcp/commit/9008dbe8a94e83b822f28a1c0190f281882b7fcc))
* github pipelines ([#9](https://github.com/s-stefanov/actual-mcp/issues/9)) ([e9ae9ff](https://github.com/s-stefanov/actual-mcp/commit/e9ae9ff2a53c19ba9065804c64fb257bfbc3a8f7))
* Refactoring of tools & types ([#5](https://github.com/s-stefanov/actual-mcp/issues/5)) ([af9d185](https://github.com/s-stefanov/actual-mcp/commit/af9d1850ca76315185f36331f758597f510a4528))


### Bug Fixes

* docker run with pre-compiled binaries ([#4](https://github.com/s-stefanov/actual-mcp/issues/4)) ([2171a0f](https://github.com/s-stefanov/actual-mcp/commit/2171a0f5ccb2cd1ecc29affb86fb9ae6e3710200))
