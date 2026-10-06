

## Phase 13 — Design Engine v1

Design movement er **Nordic editorial systems design**: rólegt, nákvæmt og með nægu whitespace, en með sterkri accent-línu sem gerir generated app auðþekkjanlegt. `shared/designEngine.ts` er single source of truth fyrir theme IDs, tokens og component registry. `shared/appSpec.ts` heldur backward compatibility með defaults fyrir eldri versions.

Fyrstu themes eru Amplify Nordic (bjart, náttúrulegt og íslenskt), Warm Ember (hlýtt fyrir þjónustu og bókanir) og Editorial Ink (dökkt, ritstjórnarlegt og skapandi). Rendererinn notar CSS custom properties frá völdu themei; theme switcherinn er preview-only og breytir ekki persisted app version eða Neon records. Component registry takmarkar hvaða primitives AI/generated renderer má nota og gerir næsta UX Planner/Design System Injector áfanga deterministic.
