# Pantry Recipe App: MVP Design

## Product goal

The app helps a signed-in user turn food they have into a practical recipe. The user enters ingredients, reviews recipe ideas, chooses a serving count, cooks from clear steps, and saves the version they made. The web app accepts manual ingredient entry. The iOS and Android apps also recognize ingredients from a photo.

The MVP targets public users and supports cross-device sync. It favors a short path from ingredients to cooking while keeping pantry management and recipe history close at hand.

## Success criteria

A user can:

- create an account and see the same data on web and mobile;
- enter ingredients by hand on each platform;
- photograph food on mobile, correct the detected list, and use it as recipe input;
- request recipes that respect serving count, allergies, dietary preferences, and optional-ingredient permission;
- distinguish available ingredients from optional additions;
- follow ordered cooking instructions;
- see estimated nutrition and improve its precision by confirming quantities;
- edit and save the version they cooked;
- find cooked recipes in history and mark any saved recipe as a favorite.

## MVP scope

### Included

- Responsive web app with manual ingredient entry
- iOS and Android apps with manual entry and photo recognition
- Email and password authentication
- Cross-device sync
- Persistent pantry list
- Serving-count selection
- Strict allergy exclusions
- Dietary-preference filters that the user can override for a generation request
- Recipe generation from available ingredients
- Optional ingredients that the app labels as missing
- Several recipe suggestions per request
- Ordered recipe instructions
- Estimated and quantity-based nutrition
- Recipe editing
- Cooking history
- Saved personal recipe versions
- Favorites
- Retry, correction, and incomplete-data states

### Deferred

- Google and Apple sign-in
- Automatic pantry deduction after cooking
- Expiration tracking
- Shopping lists
- Barcode scanning
- Meal planning
- Social sharing, community recipes, ratings, and payments
- Photo input on the web

The app leaves pantry contents unchanged after the user cooks a recipe.

## Platforms and architecture

### Client

Expo and TypeScript provide one shared application for iOS, Android, and web. Expo Router handles navigation. Shared modules own domain types, validation, state, and API access. Platform-specific modules own camera permissions, image capture, and mobile photo upload. Web builds omit photo controls and camera permissions.

The client separates screens from domain modules:

- `auth` handles sessions and account screens;
- `pantry` handles stored ingredients and ingredient selection;
- `generation` prepares requests and presents recipe ideas;
- `recipes` displays, edits, saves, and favorites recipes;
- `profile` manages allergies, dietary preferences, and account data;
- `camera` handles mobile capture and upload.

### Backend

Supabase provides email and password authentication, PostgreSQL, row-level security, cross-device sync, and private image storage. Server functions handle photo recognition, recipe generation, nutrition lookup, calculation, and response validation. The client receives no AI or nutrition provider credentials.

Provider adapters isolate external AI and nutrition APIs. The team can replace a provider without changing client contracts or stored recipe data.

### Request flow

1. The client sends confirmed ingredients, servings, restrictions, dietary preferences, and optional-ingredient permission to a server function.
2. The server normalizes ingredient names and checks the request against allergy exclusions.
3. The recipe provider returns structured recipe candidates.
4. The server validates the structure, ingredient classifications, and allergen rules.
5. The nutrition adapter matches ingredients and calculates available values.
6. The server stores the generation request and valid candidates, then returns them to the client.

For mobile photo input, the client uploads a private image first. The recognition function returns ingredient candidates and confidence values. The user confirms, removes, renames, or adds items before recipe generation. The app does not generate a recipe from an unconfirmed photo result.

## User experience

### Navigation and home

The main navigation contains Cook, Recipes, Pantry, and Profile. The home screen opens on Cook.

The Cook screen places ingredient entry and the primary `Find recipes` action first. A compact pantry summary and recent cooked recipes sit below it. The web screen shows manual entry. Mobile screens show manual entry and `Take a photo`.

The interface uses a warm food-focused palette, accessible contrast, readable type, and touch targets of at least 44 by 44 points. Labels and icons distinguish available, optional, and blocked ingredients. Color never carries those meanings alone.

### Core recipe journey

#### 1. Confirm inputs

The user reviews the ingredients they want to use, chooses a serving count, and sees active allergies and dietary preferences. The user can permit optional additions for the current request. Optional additions remain disabled by default.

#### 2. Compare suggestions

The app presents recipe cards with title, preparation time, difficulty, ingredient coverage, optional additions, and estimated calories per serving when available. The app labels each optional addition as missing. A recipe cannot contain an ingredient that matches an allergy exclusion.

#### 3. Review and cook

The recipe detail shows serving count, ingredients, quantities, ordered steps, time, and nutrition. The user can change servings before cooking. The app scales quantities from the recipe's base yield.

The app labels nutrition as `Estimated` until the user confirms all material ingredient quantities. After confirmation, it labels the calculation `Based on confirmed quantities`. The nutrition panel shows calories, protein, carbohydrates, and fat per serving and for the full recipe. Missing nutrient matches produce an `Incomplete` label and identify the unmatched ingredients.

#### 4. Personalize and save

The user can edit the title, serving count, ingredients, quantities, steps, and notes. Ingredient or quantity edits request a new nutrition calculation. `Mark as cooked` saves a permanent personal version and adds it to history. The user can favorite or unfavorite a saved recipe from the detail screen or history.

## Ingredient rules

The request divides ingredients into two groups:

- `available`: ingredients the user confirmed;
- `optional`: additions the recipe may use when the user permits them.

With optional additions disabled, every recipe ingredient must come from `available`, except water. Salt, oil, and other common staples count as ingredients and must appear in the user's list. With optional additions enabled, the recipe may include missing items, and the response must mark each one as optional.

Allergy exclusions take precedence over available ingredients, dietary preferences, and optional additions. The server rejects any recipe that contains an excluded allergen or lacks enough ingredient information for an allergy check. Dietary preferences filter generation by default. The user can override a dietary preference for one request; the user cannot override an allergy exclusion inside a generation request.

## Nutrition and serving rules

Quick suggestions can use provider estimates based on recipe quantities. The app must label those values as estimates.

The precise path asks the user to confirm the quantity and unit for each material ingredient. The server converts supported units, matches each ingredient to a nutrition record, totals the nutrients, and divides them by the serving count. A serving-count change scales ingredient quantities and keeps the per-serving nutrition constant when the full recipe scales in direct proportion.

The server never invents a nutrient value. It returns unmatched ingredients and partial totals when source data is missing.

## Recipe history and editing model

The system distinguishes three records:

- A `generation request` stores the inputs and restrictions used for one request.
- A `generated recipe` stores the validated provider output.
- A `user recipe` stores the version the user cooked or chose to save.

Saving creates a user recipe from a generated recipe. Later edits update the user recipe and preserve its source reference. The generated recipe remains unchanged. History lists user recipes marked as cooked. Favorites point to user recipes, which prevents later provider changes from altering saved content.

## Data model

The backend stores these main entities:

- `profiles`: user identity metadata and display preferences
- `allergy_exclusions`: strict allergen rules for a user
- `dietary_preferences`: default recipe filters
- `pantry_items`: normalized name, user label, optional quantity and unit
- `photo_scans`: private image reference, status, and recognition result
- `generation_requests`: ingredients, servings, restrictions, and optional-addition setting
- `generated_recipes`: structured validated recipe output and estimate metadata
- `user_recipes`: editable personal recipe snapshot, cooked status, and notes
- `user_recipe_ingredients`: ingredient, amount, unit, classification, and nutrition match
- `user_recipe_steps`: ordered instructions
- `favorites`: user-to-user-recipe relation
- `nutrition_calculations`: totals, per-serving values, source metadata, and unmatched items

Each user-owned table includes a user identifier and row-level policies that restrict access to its owner. Server functions use the authenticated user identifier rather than accepting one from request content.

## API boundaries

The client uses these backend operations:

- sign up, sign in, sign out, and password reset;
- list, create, update, and delete pantry items;
- upload a mobile photo and request recognition;
- create a generation request;
- fetch generated recipe candidates;
- recalculate nutrition;
- save or update a user recipe;
- mark a recipe as cooked;
- list history and favorites;
- favorite or unfavorite a user recipe;
- read and update profile restrictions.

Recipe and recognition functions return typed success or error objects. Provider responses do not pass through to the client.

## Error handling

- A failed or low-confidence photo scan returns editable candidates and a manual-entry path.
- A failed recipe request keeps its inputs and offers retry.
- A response that violates its schema or allergy rules never reaches the client. The server retries within a fixed limit, then returns a generation error.
- Missing nutrition matches produce partial values, an incomplete label, and the unmatched ingredient names.
- An expired session sends the user through sign-in and resumes the pending action after authentication when possible.
- A sync conflict uses the latest server timestamp for pantry and profile fields. Recipe edits require a fresh version token; the client asks the user to reload if another device saved a newer version.
- A network loss keeps unsaved form state on the device. The client submits after connectivity returns or when the user retries.
- Photo uploads use size and content-type limits. The backend deletes temporary scan images after the configured retention period.

## Security and privacy

Row-level security protects all user-owned records. Private storage policies protect food photos. The server checks authentication, ownership, request size, and rate limits before calling paid providers.

The app asks for camera or photo-library permission only when a mobile user selects photo input. The app explains why it needs the image and how long it retains it. Users can delete scans, recipes, pantry data, and their account.

The product must present allergy filtering as a safety aid rather than a medical guarantee. Recipe screens show the active exclusions and ask users to verify packaged-food labels and cross-contamination risks.

## Testing strategy

### Unit tests

- ingredient normalization and classification
- allergen blocking
- optional-ingredient enforcement
- serving scaling and unit conversion
- nutrition totals and per-serving calculations
- recipe edit validation

### Integration tests

- authentication and row-level security
- cross-device pantry and recipe sync
- private photo upload and ownership
- recognition response validation
- recipe provider schema validation and retry limits
- nutrition provider matching and incomplete results
- version conflicts during recipe edits

### End-to-end tests

- web manual entry through saved cooked recipe
- mobile manual entry through saved cooked recipe
- mobile photo capture, correction, generation, and saving
- allergy exclusion across generation and editing
- estimated nutrition changing to quantity-based nutrition
- history and favorite sync between devices

The release pipeline runs unit and integration tests on each change. A pre-release build runs end-to-end tests on web, iOS, and Android before public distribution.

## Delivery sequence

1. Establish the Expo application, authentication, navigation, database schema, and row-level security.
2. Build pantry management and the manual Cook flow on web and mobile.
3. Add structured recipe generation, validation, and suggestion screens.
4. Add recipe detail, serving scaling, nutrition, editing, history, and favorites.
5. Add mobile photo recognition and confirmation.
6. Complete accessibility, error-state, security, and end-to-end testing.

The implementation plan will split these stages into test-driven tasks with file-level changes and verification commands.
