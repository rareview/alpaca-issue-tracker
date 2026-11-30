# JavaScript Filters And Browser API

Alpaca Issue Tracker exposes JavaScript filters through WordPress `wp.hooks.applyFilters()` and `wp.hooks.addFilter()`. These filters allow integrations to extend the React UI without patching plugin internals.

Use `wp.hooks.addFilter()` from code that runs in the same WordPress admin context as Alpaca.

## Settings Screens

### `alpaca.settings.tabs`

**Type:** Filter.

**Purpose:** Adds, removes, or reorders tabs in the Configure screen before the tab panel renders.

**Parameters**

| Parameter  | Type            | Description                                             |
| ---------- | --------------- | ------------------------------------------------------- |
| `$tabs`    | `Array<Object>` | Current tab definitions for the Configure screen.       |
| `$context` | `Object`        | Context object containing the current `statuses` array. |

### `alpaca.settings.tabContent`

**Type:** Filter.

**Purpose:** Returns custom tab content for a settings tab. Return `null` to leave a tab unhandled.

**Parameters**

| Parameter  | Type              | Description                                                           |
| ---------- | ----------------- | --------------------------------------------------------------------- |
| `$content` | `ReactNode\|null` | Existing tab content. Alpaca passes `null` before custom filters run. |
| `$tab`     | `Object`          | Active tab definition with `name`, `title`, and `className`.          |
| `$context` | `Object`          | Context object containing the current `statuses` array.               |

**Example**

```jsx
const { addFilter } = wp.hooks;
const { createElement } = wp.element;
const { __ } = wp.i18n;

addFilter('alpaca.settings.tabs', 'my-plugin/settings-tab', (tabs) => [
  ...tabs,
  {
    name: 'my-plugin',
    title: __('My Plugin', 'my-plugin'),
    className: 'alpaca-settings-tab--my-plugin',
  },
]);

addFilter(
  'alpaca.settings.tabContent',
  'my-plugin/settings-tab-content',
  (content, tab, context) => {
    if ('my-plugin' !== tab.name) {
      return content;
    }

    return createElement(
      'div',
      { className: 'alpaca-settings-tab-content' },
      createElement('p', null, __('Custom settings go here.', 'my-plugin')),
    );
  },
);
```

### `alpaca.settings.additionalRows`

**Type:** Filter.

**Purpose:** Injects additional `<tr>` rows into the main Settings tab table.

**Parameters**

| Parameter  | Type              | Description                                                               |
| ---------- | ----------------- | ------------------------------------------------------------------------- |
| `$rows`    | `ReactNode\|null` | Existing row markup. Alpaca passes `null` before third-party filters run. |
| `$context` | `Object`          | Context object containing the current `statuses` array.                   |

### `alpaca.settings.afterTable`

**Type:** Filter.

**Purpose:** Injects content after the main Settings tab table.

**Parameters**

| Parameter  | Type              | Description                                                            |
| ---------- | ----------------- | ---------------------------------------------------------------------- |
| `$content` | `ReactNode\|null` | Existing content. Alpaca passes `null` before third-party filters run. |
| `$context` | `Object`          | Context object containing the current `statuses` array.                |

## Notification Preferences

### `alpaca.notificationPreferences.tabs`

**Type:** Filter.

**Purpose:** Adds or reorders tabs in the notification preferences interface.

**Parameters**

| Parameter  | Type            | Description                                         |
| ---------- | --------------- | --------------------------------------------------- |
| `$tabs`    | `Array<Object>` | Current notification preference tab definitions.    |
| `$context` | `Object`        | Context object containing the available `channels`. |

### `alpaca.notificationPreferences.tabContent`

**Type:** Filter.

**Purpose:** Returns custom content for a notification preferences tab. Return `null` to leave a tab unhandled.

**Parameters**

| Parameter  | Type              | Description                                                                             |
| ---------- | ----------------- | --------------------------------------------------------------------------------------- |
| `$content` | `ReactNode\|null` | Existing tab content. Alpaca passes `null` before custom filters run.                   |
| `$tab`     | `Object`          | Active tab definition.                                                                  |
| `$context` | `Object`          | Context object containing `channels`, `preferences`, `channelStatus`, and save helpers. |

## Board And Issue UI Filters

### `alpaca.board.controls`

**Type:** Filter.

**Purpose:** Replaces or extends the board header control list.

**Parameters**

| Parameter   | Type            | Description                                                              |
| ----------- | --------------- | ------------------------------------------------------------------------ |
| `$controls` | `Array<Object>` | Default board control descriptors.                                       |
| `$context`  | `Object`        | Context with selector, containers, active filters, and setter callbacks. |

**Example**

```jsx
const { addFilter } = wp.hooks;
const { createElement } = wp.element;
const { __ } = wp.i18n;

const CustomBoardControl = ({ onClearFilter }) =>
  createElement(
    'button',
    {
      type: 'button',
      className: 'components-button is-secondary',
      onClick: onClearFilter,
    },
    __('Clear filters', 'my-plugin'),
  );

addFilter(
  'alpaca.board.controls',
  'my-plugin/board-control',
  (controls, context) => [
    ...controls,
    {
      key: 'my-plugin-clear-filters',
      component: CustomBoardControl,
      props: {
        onClearFilter: context.onClearFilter,
      },
    },
  ],
);
```

### `alpaca.container.menuControls`

**Type:** Filter.

**Purpose:** Rewrites the menu actions available for a board column or container.

**Parameters**

| Parameter       | Type            | Description                                                                  |
| --------------- | --------------- | ---------------------------------------------------------------------------- |
| `$menuControls` | `Array<Object>` | Current container menu control descriptors.                                  |
| `$context`      | `Object`        | Context including container state, visible items, and bulk action callbacks. |

### `alpaca.item.controls`

**Type:** Filter.

**Purpose:** Adds or replaces issue card controls such as the built-in watchlist star.

**Parameters**

| Parameter    | Type            | Description                                                            |
| ------------ | --------------- | ---------------------------------------------------------------------- |
| `$controls`  | `Array<Object>` | Current card control descriptors or renderable elements.               |
| `$itemProps` | `Object`        | Card state including slug, item fields, watchlist state, and callback. |

**Example**

```jsx
const { addFilter } = wp.hooks;
const { createElement } = wp.element;

addFilter(
  'alpaca.item.controls',
  'my-plugin/item-control',
  (controls, item) => [
    ...controls,
    {
      key: 'my-plugin-issue-id',
      isActive: true,
      element: createElement(
        'span',
        { className: 'my-plugin-issue-id' },
        `#${item.id}`,
      ),
    },
  ],
);
```

### `alpaca.item.card.media`

**Type:** Filter.

**Purpose:** Adds media components as direct children of an issue card, before its body.

**Parameters**

| Parameter    | Type              | Description                                                    |
| ------------ | ----------------- | -------------------------------------------------------------- |
| `$media`     | `ReactNode\|null` | Current card media markup.                                     |
| `$itemProps` | `Object`          | Card fields including slug, ID, content, metadata, and counts. |

Provide custom metadata for existing cards through [`alpaistr_board_card_meta`](core-and-admin.md#alpaistr_board_card_meta). For a new card, an [after-create callback](#alpacaissuebelowmeta) can add the same field to `issue.meta` once its save succeeds. Alpaca does not provide `heroImage` by default.

**Example**

```jsx
const { addFilter } = wp.hooks;
const { createElement, Fragment } = wp.element;
const { CardMedia } = wp.components;

addFilter('alpaca.item.card.media', 'my-plugin/card-media', (media, item) =>
  item?.meta?.heroImage
    ? createElement(
        Fragment,
        null,
        media,
        createElement(
          CardMedia,
          null,
          createElement('img', { src: item.meta.heroImage, alt: '' }),
        ),
      )
    : media,
);
```

### `alpaca.item.datapoints`

**Type:** Filter.

**Purpose:** Adds or replaces the rendered metadata datapoints shown on issue cards.

**Parameters**

| Parameter    | Type              | Description                                                      |
| ------------ | ----------------- | ---------------------------------------------------------------- |
| `$content`   | `ReactNode\|null` | Current datapoint markup.                                        |
| `$itemProps` | `Object`          | Item fields including slug, ID, metadata, assignees, and counts. |

**Example**

```jsx
const { addFilter } = wp.hooks;
const { createElement, Fragment } = wp.element;

addFilter('alpaca.item.datapoints', 'my-plugin/item-marker', (content, item) =>
  createElement(
    Fragment,
    null,
    content,
    item?.isInternal
      ? createElement('span', { className: 'my-plugin-marker' }, 'Internal')
      : null,
  ),
);
```

### `alpaca.item.card.dataAttributes`

**Type:** Filter.

**Purpose:** Adds extra `data-*` attributes to the root board card element.

**Parameters**

| Parameter     | Type     | Description                                                |
| ------------- | -------- | ---------------------------------------------------------- |
| `$attributes` | `Object` | Existing attribute map.                                    |
| `$item`       | `Object` | Card data including slug, assignees, labels, and metadata. |

### `alpaca.item.commentCount.agentType`

**Type:** Filter.

**Purpose:** Chooses which comment agent types are counted for the comment count datapoint.

**Parameters**

| Parameter     | Type                  | Description                                                                      |
| ------------- | --------------------- | -------------------------------------------------------------------------------- |
| `$agentTypes` | `Array<string>\|null` | Requested comment agent types. Returning `null` leaves the base count unchanged. |
| `$itemProps`  | `Object`              | Item fields passed to the resolver, including slug.                              |

### `alpaca.item.commentCount`

**Type:** Filter.

**Purpose:** Overrides the final numeric comment count displayed on the card.

**Parameters**

| Parameter  | Type     | Description                                                             |
| ---------- | -------- | ----------------------------------------------------------------------- |
| `$count`   | `number` | Comment count after Alpaca resolves any requested agent type filtering. |
| `$context` | `Object` | Item fields, slug, and requested agent types.                           |

### `alpaca.label_color_options`

**Type:** Filter.

**Purpose:** Replaces or extends the color palette offered by the label manager.

**Parameters**

| Parameter | Type            | Description               |
| --------- | --------------- | ------------------------- |
| `$colors` | `Array<string>` | Current label color list. |

### `alpaca.issue.abovetabs`

**Type:** Filter.

**Purpose:** Inserts content above the tab panel in the issue modal.

**Parameters**

| Parameter  | Type              | Description                                                       |
| ---------- | ----------------- | ----------------------------------------------------------------- |
| `$content` | `ReactNode\|null` | Existing content. Alpaca passes `null` before custom filters run. |
| `$context` | `Object`          | Context with the current `issueId` and `meta` payload.            |

### `alpaca.issue.belowmeta`

**Type:** Filter.

**Purpose:** Inserts content below the issue metadata fields, including while creating an issue.

**Parameters**

| Parameter  | Type              | Description                                                              |
| ---------- | ----------------- | ------------------------------------------------------------------------ |
| `$content` | `ReactNode\|null` | Existing content. Alpaca passes `null` before custom filters run.        |
| `$context` | `Object`          | Context with `issueId`, `meta`, `isCreating`, and `registerAfterCreate`. |

`registerAfterCreate` accepts a callback that receives `{ id, issue, statusId }` and returns an unregister function. Alpaca captures the callbacks when submission starts, then awaits them in registration order after creating the issue. If a callback rejects, **Retry Save** resumes at that callback without creating another issue or repeating callbacks that succeeded. If only the comment fails, **Retry Comment** does not rerun the callbacks.

Callbacks are captured for the lifetime of that submission. If a retry needs current form input, read it from a ref inside the callback. Make writes safe to retry if the callback can fail after it has partially saved.

To display saved media immediately, set `issue.meta = { ...issue.meta, heroImage: imageUrl }` inside the callback after the image URL has been saved. That updates the new card, not the database. Use the PHP filter above to supply the persisted URL after reload.

## Comments, Search, And Reporting

### `alpaca.commentingTips`

**Type:** Filter.

**Purpose:** Adds or rewrites the help tips shown next to issue comment forms.

**Parameters**

| Parameter | Type            | Description                                          |
| --------- | --------------- | ---------------------------------------------------- |
| `$tips`   | `Array<Object>` | Tip entries with `text` and optional `placeholders`. |

**Example**

```jsx
const { addFilter } = wp.hooks;
const { __ } = wp.i18n;

addFilter('alpaca.commentingTips', 'my-plugin/comment-tip', (tips) => [
  ...tips,
  {
    text: __('Use @mentions to notify teammates.', 'my-plugin'),
  },
]);
```

### `alpaca.isIssueCommentEditable`

**Type:** Filter.

**Purpose:** Overrides whether an issue comment is editable in the current UI state.

**Parameters**

| Parameter               | Type            | Description                                          |
| ----------------------- | --------------- | ---------------------------------------------------- |
| `$isEditable`           | `boolean`       | Alpaca Issue Tracker's default editability decision. |
| `$comment`              | `Object`        | Comment payload.                                     |
| `$defaultEditableTypes` | `Array<string>` | Default editable agent types.                        |

### `alpaca.commentObject`

**Type:** Filter.

**Purpose:** Normalizes or augments comment objects before Alpaca broadcasts them through JavaScript actions.

**Parameters**

| Parameter  | Type     | Description                            |
| ---------- | -------- | -------------------------------------- |
| `$comment` | `Object` | Comment payload about to be broadcast. |

### `alpaca.search.commentAgentTypes`

**Type:** Filter.

**Purpose:** Controls which comment agent types are included when search results are built from comment matches.

**Parameters**

| Parameter     | Type                  | Description                                                              |
| ------------- | --------------------- | ------------------------------------------------------------------------ |
| `$agentTypes` | `Array<string>\|null` | Requested comment agent types. Alpaca defaults to `['human', 'create']`. |
| `$context`    | `Object`              | Search context containing the current `query` and fetched `comments`.    |

**Example**

```jsx
const { addFilter } = wp.hooks;

addFilter(
  'alpaca.search.commentAgentTypes',
  'my-plugin/search-agent-types',
  (agentTypes) => [...agentTypes, 'my_custom_agent'],
);
```

### `alpaca.reportTab.excludedTaxonomies`

**Type:** Filter.

**Purpose:** Controls which taxonomies are omitted from the issue report tab.

**Parameters**

| Parameter     | Type            | Description                                               |
| ------------- | --------------- | --------------------------------------------------------- |
| `$taxonomies` | `Array<string>` | Taxonomy slugs that Alpaca will hide from the report tab. |

### `alpaca.api.root`

**Type:** Filter.

**Purpose:** Rewrites the REST root used by Alpaca Issue Tracker's browser-side API helper before requests are sent.

**Parameters**

| Parameter  | Type     | Description                                                          |
| ---------- | -------- | -------------------------------------------------------------------- |
| `$root`    | `string` | Current resolved REST root.                                          |
| `$context` | `Object` | Context with `configuredRoot`, `hasCustomRoot`, and `currentOrigin`. |

## Item Datapoint Browser API

The public registration API is available at `window.alpaca.itemDatapoints`.

### `window.alpaca.itemDatapoints.register()`

**Type:** Browser API.

**Purpose:** Registers a new card datapoint and wires it into the `alpaca.item.datapoints` filter chain.

**Parameters**

| Parameter       | Type     | Description                                    |
| --------------- | -------- | ---------------------------------------------- |
| `$registration` | `Object` | Datapoint registration object described below. |

Registration fields:

| Field            | Required | Purpose                                                                              |
| ---------------- | -------- | ------------------------------------------------------------------------------------ |
| `slug`           | Yes      | Unique datapoint slug.                                                               |
| `callback`       | Yes      | Function that receives current content and item props, then returns updated content. |
| `label`          | No       | Human-readable label shown in settings. Falls back to the slug.                      |
| `description`    | No       | Optional settings description.                                                       |
| `namespace`      | No       | WordPress hook namespace. Falls back to `alpaca/item/datapoint/{slug}`.              |
| `defaultEnabled` | No       | Whether the datapoint is visible by default. Defaults to `true`.                     |

**Example**

```jsx
const { createElement, Fragment } = wp.element;
const { __ } = wp.i18n;

window.alpaca.itemDatapoints.register({
  slug: 'client_reference',
  label: __('Client Reference', 'my-plugin'),
  description: __(
    'Shows a client reference value on issue cards.',
    'my-plugin',
  ),
  namespace: 'my-plugin/item/client-reference',
  defaultEnabled: false,
  callback: (content, item) => {
    const reference = item?.meta?.client_reference?.[0];

    if (!reference) {
      return content;
    }

    return createElement(
      Fragment,
      null,
      content,
      createElement(
        'span',
        { className: 'my-plugin-client-reference' },
        reference,
      ),
    );
  },
});
```

### `window.alpaca.itemDatapoints.getRegistered()`

**Type:** Browser API.

**Purpose:** Returns the registered datapoint metadata list.

**Parameters:** This method does not accept any parameters.

### `window.alpaca.itemDatapoints.getVisibility()`

**Type:** Browser API.

**Purpose:** Returns the current datapoint visibility map.

**Parameters:** This method does not accept any parameters.

### `window.alpaca.itemDatapoints.fetchVisibility()`

**Type:** Browser API.

**Purpose:** Refreshes datapoint visibility from `wp/v2/settings`.

**Parameters:** This method does not accept any parameters.

### `window.alpaca.itemDatapoints.saveVisibility()`

**Type:** Browser API.

**Purpose:** Persists datapoint visibility to the `alpaistr_item_datapoint_visibility` setting.

**Parameters**

| Parameter     | Type     | Description                             |
| ------------- | -------- | --------------------------------------- |
| `$visibility` | `Object` | Visibility map keyed by datapoint slug. |

## Browser Services API

The board application exposes selected REST helpers on `window.alpaca.services` for third-party admin scripts running on the same page. These helpers use Alpaca's REST root middleware and the current user's WordPress session (including REST nonce handling when applicable).

### `window.alpaca.services.userApi.fetchAllAssignees()`

**Type:** Browser API.

**Purpose:** Returns assignable users formatted for board UI consumption (id, displayName, slug, avatar).

**Parameters:** This method does not accept any parameters.

**Returns:** `Promise<Array<Object>>` User summaries.

### `window.alpaca.services.issueApi.fetchIssue()`

**Type:** Browser API.

**Purpose:** Loads full issue details from `GET /alpaca/v1/get/{id}`.

**Parameters**

| Parameter | Type               | Description |
| --------- | ------------------ | ----------- |
| `$id`     | `number`\|`string` | Issue ID.   |

### `window.alpaca.services.issueApi.updateIssue()`

**Type:** Browser API.

**Purpose:** Updates an issue via `POST /alpaca/v1/update/{id}`.

**Parameters**

| Parameter | Type               | Description     |
| --------- | ------------------ | --------------- |
| `$id`     | `number`\|`string` | Issue ID.       |
| `$data`   | `Object`           | Update payload. |

### `window.alpaca.services.issueApi.fetchStatuses()`

**Type:** Browser API.

**Purpose:** Loads board status terms from `GET /alpaca/v1/statuses`.

**Parameters:** This method does not accept any parameters.

### `window.alpaca.services.issueApi.fetchUsers()`

**Type:** Browser API.

**Purpose:** Loads assignable users from `GET /alpaca/v1/users`.

**Parameters:** This method does not accept any parameters.

### `window.alpaca.services.issueApi.fetchIssueCommentCount()`

**Type:** Browser API.

**Purpose:** Loads comment count and last activity metadata from `GET /alpaca/v1/comment-count/{id}`.

**Parameters**

| Parameter | Type               | Description |
| --------- | ------------------ | ----------- |
| `$id`     | `number`\|`string` | Issue ID.   |
