# HA Menubar Remote

[中文说明](README.zh-CN.md) · [MIT](LICENSE)

Click the house in your Mac menu bar to change the channel, check what plays next, or see how much power your desk is drawing. Home Assistant runs the dashboard. The Mac app opens it in a small WebKit window. You can also use the card in a browser. The controls are labeled in Simplified Chinese.

| Tab | What you can do |
| --- | --- |
| TV · 电视 | Control an LG webOS TV, hold a direction or volume key to repeat, switch inputs and apps, and see the scheduled progress of a live show. |
| Purifier · 净化器 | See PM2.5, watts, temperature and humidity. Select supported auto or manual presets and fan speeds while the fan is on. |
| Energy · 能源 | Explore the last 30 minutes of power, see live watts and device shares, and check desk load, today’s kWh and estimated cost in yen. |

## Try it without a TV

From this directory, run `python3 -m http.server 8080 --bind 127.0.0.1`. Open [the simulated remote](http://127.0.0.1:8080/examples/demo.html) and select 能源. The example has five fictional loads totaling 500 W, including 83 W at the desk. The daily example uses 4.000 kWh at ¥30 per kWh for an estimated ¥120.00. It simulates commands inside the page and cannot reach Home Assistant. Stop the server with Ctrl+C.

## Add the card to Home Assistant

1. Set up the LG webOS TV integration. Check the media player, source names and channel IDs in your installation. Guide support depends on the TV and the selected input.
2. Copy all files in [card](card/) together to `config/www/ha-menubar-remote/`. Add `/local/ha-menubar-remote/remote.js` as a JavaScript module in dashboard resources. Files in `www` may be accessible without signing in. Keep private configuration out of these files.
3. Create a panel view with one manual card. Paste [card.yaml](examples/card.yaml) and replace every example with your own values. Match `live_source` and app sources exactly. Quote channel IDs to preserve leading zeros. Set each `station` to the channel name reported in the player's `media_title`.
4. Merge only the fields you need from [optional.yaml](examples/optional.yaml). Replace existing keys such as `tv_power` instead of duplicating them. Check the dashboard in a browser before building the app.

**Power controls.** TV power is disabled by default. Enable it with `tv_power: true` and optionally set a dedicated `wake_button`. Without that button the card uses the media player's turn-on action. Leave `outlet_entity` unset unless the switch powers only the TV. A configured outlet is under **电视 → 更多**. Both power actions require confirmation. The card rechecks the reported state and permits cutting power only in off or standby. Check for updates and panel maintenance yourself. A sent command still needs a device state update.

**Programmes.** The card asks webOS for the current title and schedule. It labels the next show only when it starts within a minute after the scheduled end. Progress uses the broadcast clock, so delays and time shifting can change what you see. An optional `cast_entity` can provide YouTube playback metadata. For a larger guide use `type: custom:home-program` with the same TV and channel fields.

If your guide has gaps, add a `schedule_entity` sensor to each relevant channel. Supply its state as a series of start and end timestamps followed by titles, separated by pipes. For example, `2026010119000020260101193000News|2026010119300020260101200000Sports`. Each timestamp is local time in `YYYYMMDDHHmmss`. Keep the display in the station's time zone and the state within Home Assistant's length limit. Supply your own authorized listings. No guide feed is bundled.

The [example template](examples/schedule.jinja) accepts a JSON object with a `programs` array for one channel. Each row needs integer `programStart` and `programEnd` timestamps in the format above and a `title` string. Use this template as the REST sensor’s value template. It keeps up to four complete entries in order within 255 characters. An unusually long title can leave no room for a later listing. The card wraps both titles and shows the next time range.

**Purifier and energy.** Omit either section to hide its tab. Use fan presets named `auto` and `manual`, and sensors in µg/m³, W, °C and %. A configured fault sensor must report off for controls to work. The energy tab accepts nonnegative W or kW readings. Set `desk: true` for desk devices. Choose distinct loads so that a main meter and its subcircuits never count twice. The tab shows instantaneous power for the configured sensors only.

**Today’s figures.** Add an `energy_entity` (cumulative import energy) beside each device’s power `entity`, then set `tariff_entity` to an `input_number` in JPY per kWh. The tab requests the current day’s change from Recorder in Home Assistant’s time zone, using only the meters with valid data. It checks every five minutes while visible. Recorder can lag behind live watts. The estimated cost multiplies the measured kWh by the configured unit price. You can flag a partial first day with `partial_date` in `YYYY-MM-DD` format.

**Power over the last 30 minutes.** Click the green chart to expand it. Hover at either size to check the time, total watts, each device’s contribution and the desk subtotal. The daily figures stay in view. Move the pointer away for the live reading. You can also focus the chart and use the arrow keys. Click again to collapse it.

The chart reads the history of the power sensors already listed in `energy`. Home Assistant must record those sensors. Each reading applies until the next change. A missing reading leaves a gap in the trace. The live total still includes every device with a valid reading and shows how many reported. Inspecting the chart makes no additional requests.

When upgrading, copy all modules together, then reload the dashboard and menu app. Older configurations without cumulative energy meters can still show the power chart.

## Build the Mac app

Use a Mac with Xcode Command Line Tools and recent WebKit. The build targets macOS 12 or newer. Replace the example with the exact dashboard view URL.

```sh
./macos/build.sh 'https://ha.example.invalid/dashboard-remote/panel'
open 'macos/build/HA Menubar Remote.app'
```

The local build is ad hoc signed. Its URL is stored in the app bundle. Use HTTPS and omit credentials, queries and fragments. Sign in to Home Assistant from the popover. WebKit keeps the session on the Mac and restricts navigation to the configured origin, so external login redirects may fail. Right-click the house and choose **重新载入** to refresh. Rebuild to change the URL.

Run `node --test tests/*.test.js` with recent Node.js to check guide timing, energy totals and power restrictions offline. Test your own integration before relying on the controls.

If this saves you a trip to the remote, give the project a star and follow me for more Home Assistant projects.

[X · @appleandtesla](https://x.com/appleandtesla) · [Website](https://www.rikustar.com/)
