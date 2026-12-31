# Provider configuration

StreamsPlease contains no torrent sources. You give the app a JSON file that describes the sources you want to use, either as an `https` link or as a file on your device. The file says which addresses to request and how to read the answers. The app reads it as data and never runs code from it.

You are responsible for the sources you add. Only add sources you are allowed to use, for content you are authorized to access.

- [Add a configuration](#add-a-configuration)
- [Use a file on your device](#use-a-file-on-your-device)
- [Host the file](#host-the-file)
- [Start small](#start-small)
- [Document and providers](#document-and-providers)
- [Requests](#requests)
- [Reading a response](#reading-a-response)
- [Fields per operation](#fields-per-operation)
- [Full example](#full-example)
- [Limits](#limits)
- [Safety rules](#safety-rules)
- [Errors](#errors)
- [Linked devices](#linked-devices)
- [Room guests](#room-guests)

## Add a configuration

1. Open **Account settings → Providers → Provider configuration**.
2. Paste the link under **Configuration URL** and choose **Add configuration**. The app downloads the file, checks it and stores it on this device. To use a file instead, choose [**Choose file**](#use-a-file-on-your-device).
3. Under **Torrent providers**, turn providers on or off and set their order. The first provider with a valid release wins for each episode.

With a link, the app downloads the file again at startup when its copy is older than 24 hours or the last refresh failed. Choose **Refresh** to do it now. If a refresh fails, the last working version stays in use and the settings show the error. **Change URL** replaces the configuration and **Remove** deletes it. Your library, progress, provider order and switches stay.

## Use a file on your device

Select **Choose file** beside the URL field or beside **Change URL**, then pick a UTF-8 JSON file of at most 256 KB. The app checks it like a downloaded file and stores a copy. The settings show **From a file** with the name of the file.

The copy is a snapshot. The app does not follow later changes and you can move or delete the original. Choose the file again to use a new version, or choose **Change URL** to switch to a link. A file has no **Refresh**.

Many TVs have no file picker, and then **Choose file** is hidden. [Copy the configuration from a linked device](#linked-devices) instead.

## Host the file

Any host works that returns the file over `https` with status 200 and without a login. Examples are a static website, object storage or the raw file link of a Git host. The content type does not matter.

- The link has at most 2,048 characters and cannot contain a username or password. It may redirect up to five times to another public `https` address.
- The server needs a public IP address. `localhost` and addresses on your home network are refused.
- The file is UTF-8 JSON without comments, at most 256 KB.
- Anyone who knows the link can read the file. Leave out passwords and personal keys. The app hides the path of the link in the settings until you choose **Show URL**.

To publish a change, replace the file at the same address. Devices pick it up at their next refresh.

## Start small

This is a complete configuration with one provider that reads a JSON API.

```json
{
  "format": "streamsplease-providers",
  "version": 1,
  "name": "My sources",
  "providers": [
    {
      "id": "example-api",
      "label": "Example API",
      "hosts": ["api.example.com"],
      "search": {
        "attempts": [
          {
            "url": "https://api.example.com/releases",
            "query": [["q", "{query}"]],
            "parse": {
              "type": "json",
              "items": "/results/*",
              "fields": {
                "title": { "path": "/title" },
                "infoHash": { "path": "/hash" },
                "publishedAt": { "path": "/created", "format": "unix" },
                "seeders": { "path": "/seeders" }
              },
              "emptyWhen": { "path": "/results" }
            }
          }
        ]
      }
    }
  ]
}
```

It reads answers such as this one.

```json
{
  "results": [
    {
      "title": "[Group] Example Show - 01 (1080p)",
      "hash": "0123456789abcdef0123456789abcdef01234567",
      "created": 1774018800,
      "seeders": 12
    }
  ]
}
```

## Document and providers

The document needs `format`, `version`, `name` and `providers`. `format` is always `streamsplease-providers` and `version` is `1`. `name` has at most 80 bytes. `providers` holds 1 to 16 providers in their default order. Unknown fields are refused, so a typo gives an error with its location.

| Provider field | Meaning |
| --- | --- |
| `id` | Required and unique. 1 to 32 lowercase letters, digits or hyphens. The app remembers order and switches by this ID, so keep it stable |
| `label` | Required name in the app, at most 64 bytes |
| `description` | Optional text in the settings, at most 300 bytes |
| `category` | Optional. `anime` or `general` for other series and movies. `anime` when left out. The app only asks a provider for titles of its own category |
| `enabled` | Default position of the switch. `true` when left out |
| `hosts` | Required. 1 to 16 exact lowercase host names, without `https://`, port or wildcard. Every request must use one of them |
| `limits` | Optional pacing, cache and size [limits](#limits) |
| `trackers` | At most 16 public `http`, `https` or `udp` trackers. The app adds them to magnets and keeps them when it filters the trackers of a torrent file |
| `search` | Operation that finds releases by title |
| `archive` | Operations for a browsable list of shows |
| `torrentFile` | `url` with one `{id}`, and `idPattern`, a regular expression that must match the whole release ID |
| `releasePage` | URL with one `{id}` for the public page of a release. Needs `torrentFile` |

A provider needs `search`, `archive` or both.

**`torrentFile`** lets the app download the torrent file over `https`. Starting is faster, and the app can read which episodes a season pack contains. An ID has 1 to 64 characters from `A-Z`, `a-z`, `0-9`, `_` and `-`. Without a usable torrent file, the app looks for peers by info hash through the trackers and DHT.

**`category`** needs an app version that knows the field. Older versions refuse a file that contains it and keep their last working copy. A source with both kinds of titles needs two providers, each with its own ID.

**`archive`** holds the operations `index`, `show` and `releases`, and optionally `schedule`. `pagePrefix` keeps the pages of different archives apart in your library. It defaults to the provider ID followed by `--` and has at most 40 characters. One archive may use an empty prefix. Two archives cannot share a prefix, and a prefix cannot start with `anilist-`, `imdb-` or `torrent-`. Changing it later breaks the link with shows already in your library.

## Requests

An operation is `{ "attempts": [ … ] }` with 1 to 4 attempts. The app tries the next attempt when a request or its parsing fails. When all fail, you see the error of the first one. A valid page without results counts as success.

| Attempt field | Meaning |
| --- | --- |
| `url` | `https` address on one of the provider's `hosts`. No port, fragment, credentials or backslash |
| `query` | Optional list of at most 16 `["name", "value"]` pairs, sent in this order |
| `headers` | Optional `Accept`, `Accept-Language` and `Referer`. `Referer` must be a URL on the provider's hosts |
| `parse` | How to [read the response](#reading-a-response) |

Placeholders work in `url` and in query values. The app encodes them. They cannot change the host or add a path segment.

| Operation | Placeholders |
| --- | --- |
| `search` | `{query}` |
| `archive.index` | none |
| `archive.show` | `{slug}` |
| `archive.releases` | `{slug}`, `{showId}`, `{timezone}` |
| `archive.schedule` | `{timezone}` |

`{timezone}` is a name such as `Europe/Amsterdam`. All requests are GET requests. The app does not run scripts on a page or keep cookies.

## Reading a response

`parse` needs a `type` of `json`, `xml` or `html`, and `fields`. `items`, `where` and `emptyWhen` are optional.

**`items`** selects the rows. Without it the whole document is one row.

| Type | `items` | `path` in a field |
| --- | --- | --- |
| `json` | JSON pointer where `*` stands for every value of an array or object, such as `/week/*/*` | JSON pointer from the row, such as `/title`, without `*` |
| `xml` | Element path from the root, such as `/rss/channel/item`. Include namespace prefixes | Element path from the row, such as `feed:hash` |
| `html` | CSS selector, such as `table.releases tbody > tr` | CSS selector inside the row |

**`fields`** maps a field name to its source. Every part is optional, and `{}` reads the text of the row itself.

| Part | Effect |
| --- | --- |
| `path` | Where to read. The first match counts |
| `attr` | Reads this attribute instead of the text. For XML and HTML |
| `key` | Reads the array position or object key matched by the first (`1`), second (`2`) or later `*` in `items`. For JSON |
| `regex` | Keeps the first capture group, or the whole match without a group |
| `map` | Replaces a value by another, such as `{ "yes": "true" }`. Values not listed count as missing. At most 64 values |
| `format` | `utc` turns `2026-03-20 15:00` into an ISO date in UTC. `unix` does the same for seconds since 1970 |
| `default` | Value to use when nothing was found |
| `required` | With `true`, a missing value rejects the whole response instead of only this row |
| `items`, `fields` | Nested rows, only for `downloads` |

`regex`, `map`, `format` and `default` apply in that order. Regular expressions use the [Rust syntax](https://docs.rs/regex/latest/regex/#syntax), which has no lookaround or backreferences. In JSON you write a backslash twice, such as `"\\d+"`.

**`where`** keeps the rows that pass every rule. A rule is `{ "field": "category", "equals": "anime" }` or `{ "field": "category", "matches": "^anime" }`. `matches` finds the pattern anywhere in the text unless you add `^` and `$`. The field can be one you add only for this purpose. Rows without it are dropped. At most 8 rules.

**`emptyWhen`** recognizes a valid page without results, as `{ "path": "…" }` or `{ "path": "…", "matches": "…" }`. A response without rows is an error unless this path exists and its text matches. This is how the app tells no results from a changed page or a block page.

## Fields per operation

**`search`**

| Field | Needed | Value |
| --- | --- | --- |
| `title` | yes | Full release title. The app reads the series, season, episode and resolution from it |
| `publishedAt` | yes | Date and time, at most 64 bytes |
| `seeders` | yes | Whole number |
| `infoHash` or `magnet` | one | 40 hexadecimal characters, or a magnet with a v1 hash |
| `torrentId` | no | ID for `torrentFile` and `releasePage`. An ID that does not match `idPattern` is left out |
| `trusted`, `remake` | no | On for the exact text `true`. Used to order releases with equal seeders |

Sort by seeders when the source supports it, because only the first `maxResults` rows are used. When a search returns 75 releases or more and episodes are missing, the app also searches for batches and complete seasons.

**`archive.index`** needs `title` and `slug` for each show. A slug has lowercase letters, digits and hyphens. With its prefix it has at most 160 characters. An empty index is always an error.

**`archive.show`** reads one row with optional `title`, `synopsis` and `imageUrl`. It needs `showId` when `releases` uses `{showId}`. Without a title the app shows the slug.

**`archive.releases`**

| Field | Needed | Value |
| --- | --- | --- |
| `kind` | yes | `episode` or `batch` |
| `episode` | yes | Episode number such as `01`. A range such as `01-12` for a batch |
| `show` | yes | Series title |
| `time` | yes | Time label from the source. Use `"default": ""` if it can be missing |
| `releaseDate` | yes | Date and time. It sorts the episode list, so prefer an ISO date |
| `downloads` | yes | Nested rows with `quality`, `magnet` and `torrent`, all needed |
| `name` | no | Defaults to show and episode. Must be unique per kind |

`quality` is the height without `p`, such as `1080`. `torrent` is an `https` link or an empty text.

**`archive.schedule`** needs `day`, from `Monday` to `Sunday` in English, and `title`. `slug`, `imageUrl` and `time` are optional. A show without a valid slug appears without a page.

A relative `imageUrl` is resolved against the address of the request. An image needs an `https` address on a public host, otherwise it is left out.

## Full example

All names and addresses below are fictional. **Example Index** scrapes an HTML search page and falls back to an RSS feed. **Example API** reads JSON. **Example Archive** reads its shows from HTML and its releases and schedule from JSON.

```json
{
  "format": "streamsplease-providers",
  "version": 1,
  "name": "Example sources",
  "providers": [
    {
      "id": "example-index",
      "label": "Example Index",
      "description": "Releases from several groups",
      "hosts": ["index.example.com"],
      "limits": { "intervalMs": 1000, "cacheSeconds": 600 },
      "trackers": ["udp://tracker.example.com:1337/announce"],
      "torrentFile": {
        "url": "https://index.example.com/download/{id}.torrent",
        "idPattern": "[1-9][0-9]{0,8}"
      },
      "releasePage": "https://index.example.com/view/{id}",
      "search": {
        "attempts": [
          {
            "url": "https://index.example.com/",
            "query": [["sort", "seeders"], ["q", "{query}"]],
            "headers": { "Accept": "text/html", "Accept-Language": "en" },
            "parse": {
              "type": "html",
              "items": "table.releases tbody > tr",
              "fields": {
                "category": { "attr": "data-category" },
                "title": { "path": "a.title" },
                "torrentId": { "path": "a.title", "attr": "href", "regex": "^/view/(\\d+)$" },
                "magnet": { "path": "a[href^='magnet:']", "attr": "href" },
                "publishedAt": { "path": "td.date", "format": "utc" },
                "seeders": { "path": "td.seeders" },
                "trusted": { "attr": "class", "map": { "trusted": "true" }, "default": "false" }
              },
              "where": [{ "field": "category", "equals": "anime" }],
              "emptyWhen": { "path": "p.message", "matches": "No results" }
            }
          },
          {
            "url": "https://index.example.com/feed.xml",
            "query": [["q", "{query}"]],
            "parse": {
              "type": "xml",
              "items": "/rss/channel/item",
              "fields": {
                "category": { "path": "category" },
                "title": { "path": "title" },
                "torrentId": { "path": "link", "regex": "/view/(\\d+)$" },
                "infoHash": { "path": "feed:hash" },
                "publishedAt": { "path": "pubDate" },
                "seeders": { "path": "feed:seeders" },
                "remake": { "path": "feed:remake", "map": { "yes": "true" } }
              },
              "where": [{ "field": "category", "matches": "^anime" }],
              "emptyWhen": { "path": "/rss/channel" }
            }
          }
        ]
      }
    },
    {
      "id": "example-api",
      "label": "Example API",
      "enabled": false,
      "hosts": ["api.example.com"],
      "search": {
        "attempts": [
          {
            "url": "https://api.example.com/v1/releases",
            "query": [["q", "{query}"], ["limit", "75"]],
            "parse": {
              "type": "json",
              "items": "/results/*",
              "fields": {
                "title": { "path": "/title" },
                "infoHash": { "path": "/hash" },
                "publishedAt": { "path": "/created", "format": "unix" },
                "seeders": { "path": "/stats/seeders", "default": "0" }
              },
              "emptyWhen": { "path": "/results" }
            }
          }
        ]
      }
    },
    {
      "id": "example-archive",
      "label": "Example Archive",
      "description": "Shows with a weekly schedule",
      "hosts": ["archive.example.com"],
      "archive": {
        "index": {
          "attempts": [
            {
              "url": "https://archive.example.com/shows/",
              "parse": {
                "type": "html",
                "items": "ul.shows a[href]",
                "fields": {
                  "title": {},
                  "slug": { "attr": "href", "regex": "^/shows/([a-z0-9-]+)/?$" }
                }
              }
            }
          ]
        },
        "show": {
          "attempts": [
            {
              "url": "https://archive.example.com/shows/{slug}/",
              "parse": {
                "type": "html",
                "fields": {
                  "showId": { "path": "#releases", "attr": "data-id", "regex": "^\\d+$", "required": true },
                  "title": { "path": "h1" },
                  "synopsis": { "path": ".synopsis" },
                  "imageUrl": { "path": "img.cover", "attr": "src" }
                }
              }
            }
          ]
        },
        "releases": {
          "attempts": [
            {
              "url": "https://archive.example.com/api/releases",
              "query": [["show", "{showId}"], ["tz", "{timezone}"]],
              "parse": {
                "type": "json",
                "items": "/*/*",
                "fields": {
                  "kind": { "key": 1 },
                  "name": { "key": 2 },
                  "episode": { "path": "/episode" },
                  "show": { "path": "/show" },
                  "time": { "path": "/time", "default": "" },
                  "releaseDate": { "path": "/date" },
                  "downloads": {
                    "items": "/files/*",
                    "fields": {
                      "quality": { "path": "/height" },
                      "magnet": { "path": "/magnet" },
                      "torrent": { "path": "/torrent", "default": "" }
                    }
                  }
                },
                "emptyWhen": { "path": "/episode" }
              }
            }
          ]
        },
        "schedule": {
          "attempts": [
            {
              "url": "https://archive.example.com/api/week",
              "query": [["tz", "{timezone}"]],
              "parse": {
                "type": "json",
                "items": "/week/*/*",
                "fields": {
                  "day": { "key": 1 },
                  "title": { "path": "/title" },
                  "slug": { "path": "/slug" },
                  "imageUrl": { "path": "/image" },
                  "time": { "path": "/time" }
                },
                "emptyWhen": { "path": "/week" }
              }
            }
          ]
        }
      }
    }
  ]
}
```

The HTML search reads rows like this one.

```html
<table class="releases"><tbody>
  <tr class="trusted" data-category="anime">
    <td><a class="title" href="/view/42">[Group] Example Show - 01 (1080p)</a></td>
    <td><a href="magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567">Magnet</a></td>
    <td class="date">2026-03-20 15:00</td>
    <td class="seeders">12</td>
  </tr>
</tbody></table>
```

The RSS feed has items like this one.

```xml
<rss xmlns:feed="https://index.example.com/feed"><channel>
  <item>
    <title>[Group] Example Show - 01 (1080p)</title>
    <link>https://index.example.com/view/42</link>
    <category>anime</category>
    <pubDate>Fri, 20 Mar 2026 15:00:00 +0000</pubDate>
    <feed:hash>0123456789abcdef0123456789abcdef01234567</feed:hash>
    <feed:seeders>12</feed:seeders>
    <feed:remake>no</feed:remake>
  </item>
</channel></rss>
```

The archive releases use the object keys for the kind and the name.

```json
{
  "episode": {
    "Example Show - 01": {
      "episode": "01",
      "show": "Example Show",
      "time": "17:00",
      "date": "2026-03-20T15:00:00Z",
      "files": [
        { "height": "1080", "magnet": "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567" }
      ]
    }
  },
  "batch": {}
}
```

## Limits

Values in `limits` outside the bounds move to the nearest bound.

| Field | Default | Bounds | Meaning |
| --- | --- | --- | --- |
| `intervalMs` | 750 | 100 to 60000 | Time between requests |
| `concurrency` | 1 | 1 to 4 | Requests at the same time |
| `cacheSeconds` | 300 | 0 to 86400 | How long an answer is reused |
| `cooldownSeconds` | 30 | 0 to 300 | Pause after a network failure. 0 turns it off |
| `timeoutSeconds` | 10 | 2 to 30 | Maximum time for a request |
| `maxBytes` | 1048576 | 1024 to 8388608 | Maximum size of a response |
| `maxResults` | 75 | 1 to 200 | Rows used from a search |

These bounds are fixed: 24 fields per parser, 32 KB per text, 32 levels of XML, 256 bytes per selector or pointer, 512 bytes per regular expression, 2,048 characters per URL and 4 MB per torrent file. A file has at most 128 regular expressions that together compile to at most 16 MB, with 1 MB for each. A response has at most 20,000 rows, including the nested rows of `downloads`, and 16 MB of text over all rows. Text you read in several rows or fields counts each time. A JSON key longer than 1,024 bytes counts as missing. An XML document with a DOCTYPE is refused.

An HTTP 403, 429 or 5xx answer always pauses the provider for a while. Later attempts fail too during that pause. Be considerate with the interval, because every user of your file sends these requests.

## Safety rules

- Every request uses `https`, goes to a public address and stays on the provider's `hosts`, also after a redirect.
- The file cannot run code, open files, start programs or put HTML in the app.
- The link, or the name of the file you chose, is stored in app data on your device together with the last valid document. Windows protects them with your Windows account. They never enter profile files, library exports, room messages or logs.
- Search terms, series titles and your IP address reach the providers that are switched on. Turn a provider off to stop its requests. The person who hosts the file can change what the app requests, so only use a file from someone you trust.

## Errors

An invalid file is refused and the current configuration stays. The message names the location of the problem, for example `providers[0].search.attempts[0].parse.fields.seeders: is missing.`

| Message | What to check |
| --- | --- |
| Enter an https link to a provider configuration. | The link must be a complete `https` address |
| The link points to a private network address. | Host the file on a public server |
| The provider configuration could not be reached. | Your connection, the host name and whether it has a public address |
| The provider configuration link returned 404 Not Found. | The address, and whether the file needs a login |
| The selected provider configuration file is too large. | The file must be at most 256 KB |
| Choose an accessible file of the correct type and size. | On Android, the file must be readable and at most 256 KB |
| Choose a JSON file. | On Windows the name must end in `.json` |
| This device cannot open files. | Copy the configuration from a linked device |
| Update StreamsPlease on *device* first. | That device runs an older version that cannot share this configuration |
| The provider configuration is not valid JSON. | Comments, trailing commas, or a web page instead of the raw file |
| *Provider* returned a page this configuration does not recognise. | `items` found nothing. The page changed, blocks the app or needs `emptyWhen` |
| *Provider* returned rows this configuration cannot read. | `items` works, but no row has all needed fields |
| *Provider* did not return the *name* field. | A field with `required` is missing |
| *Provider* rejected this request (HTTP 403). | The source refuses the app. Wait before you try again |
| This source is not in your provider configuration. | The provider was removed from the file |

If one provider fails, results from the others stay available.

## Linked devices

You add the configuration once. After you [link two devices](usage.md#link-your-devices), the one without a configuration asks whether to use the one from the other device. It shows the name and number of providers. Choose **Use configuration** or **Not now**.

For devices you linked earlier, open **Account settings → Providers → Provider configuration**. Under **Copy from another device**, choose **Copy configuration** beside a device. The app asks before it replaces a configuration.

For a link, the receiving device gets the link from the other device and downloads and checks the file itself. For a file, it gets the stored document, checks it again and keeps it as a file. If that fails, it keeps its current configuration. Version 1.0.0 can only copy links, and it sees a device with a file as one without a configuration. Both devices must be online with StreamsPlease open. After copying they are independent, so a new link or file on one device does not change the other. Order and switches sync with your profile preferences.

## Room guests

Guests can watch without your configuration. The host's app sends a magnet with the info hash and trackers, and each guest downloads the video from peers. Add public `trackers` to a provider to help guests find them.

A magnet can also contain the address of a torrent file. An app only downloads that file when the address matches `torrentFile` of a provider in its own configuration. Your configuration link or file and its contents never go to the room.
