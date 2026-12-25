#!/usr/bin/env bash
#
# Walks the owner through turning Lander Plus on: Stripe, own photos, Google calendars, and last of
# all the sale. It follows stand-up.sh, whose helpers and checks it uses.
#
# Usage: plus.sh [--from <stage>] | --list
#
# It changes nothing by itself. What changes something is a command it prints for the owner to run,
# with what it changes below it. What it runs only reads: web pages, and over ssh the VPS. It never
# asks for a secret or shows one: of a setting it says whether it is there, and never its value.
#
# The answers, none of them secret, and the next stage are kept in ENV_FILE, so a stopped run can go
# on later.

set -euo pipefail

# The wizard library, the names of the server and its places, and the checks of phase 4.
# shellcheck source=stand-up.sh
source "$(dirname "${BASH_SOURCE[0]}")/stand-up.sh"

# shellcheck disable=SC2034 # The library reads it.
ENV_FILE="${LANDER_PLUS_FILE:-$HOME/.lander-plus}"

SERVER_ADDRESS="https://$LANDER_HOSTNAME"
SUPPORT_ADDRESS="support@$ROOT_DOMAIN"
POLICY_ADDRESS='https://github.com/logankuzyk/lander-ntp/blob/main/PRIVACY.md'
PHOTO_LIST="https://$ROOT_DOMAIN/new-tab/photos.json"
WEBHOOK_PATH='/v1/stripe/webhook'
PHOTOS_PATH='/v1/photos'
GOOGLE_CALLBACK_PATH='/google/callback'
SAMPLE_PHOTO="$SERVER_DIR/../.storybook/public/story-photos/mountain.webp"

# shellcheck disable=SC2016 # A dollar sign, and no variable.
MONTHLY_PRICE='US$3 a month' YEARLY_PRICE='US$24 a year'

STRIPE_SETTINGS=(STRIPE_SECRET_KEY STRIPE_PRICE_MONTHLY STRIPE_PRICE_YEARLY STRIPE_WEBHOOK_SECRET)
PHOTO_SETTINGS=(PHOTOS_R2_BUCKET PHOTOS_R2_ACCESS_KEY_ID PHOTOS_R2_SECRET_ACCESS_KEY)
GOOGLE_SETTINGS=(GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET TOKEN_ENCRYPTION_KEY)

# mem_limit: 1g, in bytes, and about as much in MB for the VPS to have free.
MEMORY_LIMIT_BYTES=1073741824
MEMORY_WANTED_MB=1000
# How often a check is repeated before the script stops by itself.
MAXIMUM_TRIES=20

STAGES=(
  stage_stripe_account
  stage_stripe_product
  stage_stripe_portal
  stage_stripe_retries
  stage_stripe_sandbox
  stage_server_update
  stage_photos_bucket
  stage_photos_server
  stage_google_project
  stage_google_server
  stage_checks
  stage_live_stripe
  stage_live_purchase
  stage_selling
)

# ── What is printed ───────────────────────────────────────────────────────

tickets() { note "Tickets: $1"; }
seen_by() { printf '  %sWho sees this:%s %s\n' "$BOLD" "$RESET" "$1"; }

indent() {
  local line
  while IFS= read -r line; do printf '%s%s\n' "$1" "$line"; done
}

# next_page URL opens a page once the one before is done with, not all of them at once.
next_page() {
  pause 'Press Enter for the next page.'
  open_url "$1"
}

# change and look print a command for the owner to run, on_vps or on_laptop, with what it does.
change() {
  "$1" "$3"
  note "Run it yourself. It changes: $2"
}
look() {
  "$1" "$3"
  note "Run it yourself. It only reads: $2"
}

# settings_to_write NAME... has the owner write settings on the VPS.
settings_to_write() {
  warn 'Type the values into .env on the VPS, in the editor. Never here, and never in a command.'
  change on_vps 'the settings, once the server starts again.' "nano $DEPLOY_DIR/.env"
  say 'The names, each with = and its value:'
  printf '    %s\n' "$@"
}

restart_server() {
  change on_vps 'the running server, which starts again with the new settings. It is away for some seconds.' \
    "cd $DEPLOY_DIR && docker compose up -d"
  look on_vps 'if it does not start, this says which setting is wrong, by its name.' \
    "cd $DEPLOY_DIR && docker compose logs --tail 20 server"
  printf '\n'
  pause 'Press Enter to check it.'
}

# The events and the version come from the server's code, so they are never out of date here.
stripe_events() {
  sed -n "/^function readAbout/,/^}/s/^ *case '\([a-z._]*\)':.*/\1/p" "$SERVER_DIR/src/stripeGateway.ts"
}
stripe_api_version() {
  sed -n "s/^export const STRIPE_API_VERSION = '\(.*\)'$/\1/p" "$SERVER_DIR/src/stripeGateway.ts"
}
google_scopes() {
  sed -n "/^export const googleScopes/,/^]/s/^ *'\(.*\)',$/\1/p" "$SERVER_DIR/src/googleGateway.ts"
}

# code_says "what" VALUE stops when the code could not be read, rather than print nothing.
code_says() {
  [[ -n "$2" ]] || {
    warn "The code no longer says $1 where this script looks. Do not go on: fix the script first."
    return 1
  }
}

print_webhook() {
  local events version
  events=$(stripe_events)
  version=$(stripe_api_version)
  code_says 'which events it uses' "$events" || return 1
  code_says 'the version of the API' "$version" || return 1
  say 'What the webhook endpoint needs, from the code of this checkout:'
  printf '    Address:     %s%s\n' "$SERVER_ADDRESS" "$WEBHOOK_PATH"
  printf '    Listens to:  your own account\n'
  printf '    Payload:     Snapshot, not Thin\n'
  printf '    API version: %s\n' "$version"
  printf '    Events, these %s and no others:\n' "$(wc -l <<<"$events" | tr -d ' ')"
  indent '      ' <<<"$events"
}

print_key_permissions() {
  say 'What the key has to be allowed. Leave all the rest at None:'
  printf '    Write: Subscriptions, Checkout Sessions, Customer portal\n'
  printf '    Read:  Invoices, Payment Intents, Charges, Refunds, Disputes, Prices, Products\n'
  note 'The names in the dashboard may differ a little. A missing one shows as HTTP_403 in the log.'
}

print_product() {
  step 'One product, with the name Lander Plus.'
  step "Price 1: $MONTHLY_PRICE. Price 2: $YEARLY_PRICE. Both in USD, and recurring."
  step 'Tax is not included in the price. Look for the tax behavior, and choose exclusive.'
  step 'Look for the product category, which is the tax code. It has to say Eligible for Managed Payments.'
  printf '    txcd_10103100  software as a service, personal use, with a download\n'
  printf '    txcd_10103000  the same, with nothing to download\n'
}

print_portal() {
  step 'Cancel subscription: on, at the end of the billing period. Cancellation reason: on.'
  step 'Payment methods: on. Invoice history: on.'
  step 'Pause subscriptions: off. The server takes a paused plan for one that has ended.'
  step 'Update quantities: off.'
  step "Terms of service link: $SERVER_ADDRESS/terms"
  step "Default redirect link: $SERVER_ADDRESS/thanks"
  step 'Save it, even if nothing had to change: until then Stripe refuses to open the portal.'
}

print_retries() {
  step 'Smart Retries: 8 tries within 2 weeks.'
  step 'When all of them fail: Cancel the subscription.'
  warn 'Not unpaid, and not past due: left past due, an account would keep Lander Plus for good.'
}

print_emails() {
  step 'On: Send emails when card payments fail. On: Send emails about expiring cards.'
  note 'Receipts, invoices and refunds are mailed by Link in any case.'
}

print_checkout_links() {
  step "Terms of service: $SERVER_ADDRESS/terms"
  step "Privacy policy: $POLICY_ADDRESS"
}

# The two locations alone, so that the certificate lines and Cloudflare's ranges of the vhost stay.
print_plus_locations() {
  print_vhost | sed -n -e '/# What Stripe sends/,/^    }/p' -e '/# An own photo/,/^    }/p'
}

# As print_vhost_trial, but over the vhost that is there, and it looks for the new locations.
print_plus_trial() {
  # shellcheck disable=SC2016 # Nothing in it is for this shell.
  printf '%s' 'rm -rf /tmp/trial; cp -R /etc/nginx /tmp/trial && ' \
    "cp /tmp/lander.conf /tmp/trial/conf.d/$LANDER_HOSTNAME.conf && " \
    'sed -i "s|/etc/nginx/conf.d|/tmp/trial/conf.d|g" /tmp/trial/nginx.conf && ' \
    "nginx -T -c /tmp/trial/nginx.conf | grep \"location = /v1/\"; " \
    'rm -rf /tmp/trial /tmp/lander.conf'
}

# ── Checks, which only read ───────────────────────────────────────────────

# As in the library, but it does not go on for ever.
until_ok() {
  local tries=1 warning="$1"
  shift
  until "$@"; do
    warn "$warning"
    ((tries < MAXIMUM_TRIES)) || {
      warn "That was try $tries. Stop here, and go on once it is put right."
      return 1
    }
    tries=$((tries + 1))
    confirm 'Check again?' || return 1
  done
}

# read_vps COMMAND runs a command on the VPS that only reads. -n, so that it leaves the answers
# typed here alone.
read_vps() {
  ssh -n -o ConnectTimeout=10 "debian@$SERVER_IPV4" "cd $DEPLOY_DIR && $1"
}

# check_settings NAME... asks the running server which settings it has. The values stay there, and a
# line that is not a name with one of the two words is not shown.
check_settings() {
  local answer name state is_complete=0
  answer=$(read_vps "docker compose exec -T server sh -c 'for name in $*; do if [ -n \"\$(printenv \$name)\" ]; then echo \$name set; else echo \$name missing; fi; done'") || {
    warn 'The VPS did not answer over ssh, or the server is not running there.'
    return 1
  }
  for name in "$@"; do
    state='not known'
    if grep -qx "$name set" <<<"$answer"; then state='set'; fi
    if grep -qx "$name missing" <<<"$answer"; then state='missing'; fi
    printf '    %-28s %s\n' "$name" "$state"
    [[ "$state" == set ]] || is_complete=1
  done
  return "$is_complete"
}

# The same of the .env for tests on this computer.
check_local_settings() {
  local name is_complete=0
  for name in "$@"; do
    if grep -qE "^$name=.+" "$SERVER_DIR/.env" 2>/dev/null; then
      printf '    %-28s set\n' "$name"
    else
      printf '    %-28s missing\n' "$name"
      is_complete=1
    fi
  done
  return "$is_complete"
}

check_container() {
  local answer limit health
  answer=$(read_vps "docker inspect --format '{{.HostConfig.Memory}} {{.State.Health.Status}}' \$(docker compose ps -q server)") || {
    warn 'The VPS did not answer over ssh, or the server is not running there.'
    return 1
  }
  read -r limit health <<<"$answer" || true
  say "The container is ${health:-not known}, with a memory limit of ${limit:-0} bytes."
  [[ "$limit" == "$MEMORY_LIMIT_BYTES" && "$health" == healthy ]]
}

check_free_memory() {
  local free
  free=$(read_vps "awk '/^MemAvailable:/ {print int(\$2 / 1024)}' /proc/meminfo") || return 1
  [[ "$free" =~ ^[0-9]+$ ]] || return 1
  say "The VPS has $free MB of memory free."
  ((free >= MEMORY_WANTED_MB))
}

# read_page PATH sets PAGE_STATUS and PAGE_BODY.
read_page() {
  local answer
  answer=$(curl --silent --show-error --max-time 20 --write-out '\n%{http_code}' "$SERVER_ADDRESS$1") || return 1
  PAGE_STATUS="${answer##*$'\n'}"
  PAGE_BODY="${answer%$'\n'*}"
}

check_pages() {
  local path is_right=0
  for path in /pricing /terms /thanks; do
    read_page "$path" || return 1
    say "$SERVER_ADDRESS$path answered $PAGE_STATUS."
    [[ "$PAGE_STATUS" == 200 && "$PAGE_BODY" == *'<h1>'* ]] || is_right=1
  done
  return "$is_right"
}

# check_selling on|off goes by the notice at the top of two pages, which is there while the switch
# is off.
check_selling() {
  local path state is_right=0
  for path in /pricing /terms; do
    read_page "$path" || return 1
    state='not known'
    if [[ "$PAGE_STATUS" == 200 && "$PAGE_BODY" == *'<h1>'* ]]; then
      state='on'
      if [[ "$PAGE_BODY" == *'class="notice"'* ]]; then state='off'; fi
    fi
    say "$path says that selling is $state."
    [[ "$state" == "$1" ]] || is_right=1
  done
  return "$is_right"
}

# check_unsigned_event STATUS... sends 20 KB that Stripe did not sign, which the server refuses: 400
# with Stripe set up, and 503 without. Were its location missing, Nginx would refuse it with 413.
check_unsigned_event() {
  local answer status
  answer=$(curl --silent --show-error --max-time 20 --write-out ' %{http_code}' --request POST \
    --header 'Content-Type: application/json' --data-binary @<(head -c 20480 /dev/zero) \
    "$SERVER_ADDRESS$WEBHOOK_PATH") || return 1
  status="${answer##* }"
  say "An event with no signature was answered $status."
  case "$answer" in
    *'"bad_signature"'*' 400') say 'Refused for its signature: Stripe is set up here.' ;;
    *'"billing_unavailable"'*' 503') say 'Refused, as Stripe is not set up here yet.' ;;
    *) return 1 ;;
  esac
  [[ " $* " == *" $status "* ]]
}

# 20 KB of nothing, with nobody signed in. Were the location for photos missing, Nginx would refuse
# it for its length, with 413.
check_unsigned_upload() {
  local answer
  answer=$(curl --silent --show-error --max-time 20 --write-out ' %{http_code}' --request PUT \
    --header 'Content-Type: image/webp' --data-binary @<(head -c 20480 /dev/zero) \
    "$SERVER_ADDRESS$PHOTOS_PATH") || return 1
  say "An upload of 20 KB with nobody signed in was answered ${answer##* }."
  [[ "$answer" == *'"signed_out"'*' 401' ]]
}

# The paid block of the photo list. The extension takes all three as off when one is not a plain
# true or false.
paid_block() {
  curl --silent --show-error --fail --max-time 20 "$PHOTO_LIST" | tr -d '[:space:]' |
    grep -o '"paid":{[^}]*}' | head -n 1
}
check_paid_block() {
  local block store is_right=0
  block=$(paid_block) || {
    warn "$PHOTO_LIST has no paid block, or did not answer."
    return 1
  }
  say "The photo list says $block"
  for store in chrome edge firefox; do
    [[ "$block" =~ \"$store\":(true|false)[,}] ]] || is_right=1
  done
  return "$is_right"
}
check_no_store_on() {
  check_paid_block && [[ "$(paid_block)" != *':true'* ]]
}
check_paid_store() {
  check_paid_block && [[ "$(paid_block)" =~ \"$1\":true[,}] ]]
}

ask_buyer() {
  ask BUYER_EMAIL 'Email of your own Lander account:'
  [[ "$BUYER_EMAIL" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$ ]] || return 1
  remember BUYER_EMAIL "$BUYER_EMAIL"
}

# ── The stages ────────────────────────────────────────────────────────────

stage_stripe_account() {
  stage 'Make the Stripe account'
  tickets 'BOT-143 (the account), BOT-148 (support mail), BOT-156 (the accountant)'
  seen_by 'nobody yet.'
  step "First give Stripe an address that works. In Cloudflare Email Routing, add $SUPPORT_ADDRESS"
  say "to your inbox, beside $PRIVACY_ADDRESS, and send it a test from another address."
  open_url 'https://dash.cloudflare.com/?to=/:account/:zone/email/routing'
  step 'Have your phone tell you of mail there. Stripe may refund a buyer when you do not answer it'
  say 'within 48 hours, and Chrome asks for an answer within three business days.'
  require "Does mail to $SUPPORT_ADDRESS reach you?"

  open_url 'https://dashboard.stripe.com/register'
  step 'Make the account, for Canada. Give the business details and the bank account for payouts.'
  next_page 'https://dashboard.stripe.com/settings/public'
  step "Look for the public business name, the statement descriptor and the support email: $SUPPORT_ADDRESS"
  note "A buyer's card statement shows LINK.COM* and then your descriptor."
  next_page 'https://dashboard.stripe.com/settings/managed-payments'
  step 'Turn on Managed Payments, and accept its terms. Stripe looks at the account first.'
  note 'What it asks for: https://docs.stripe.com/payments/managed-payments/eligibility'
  warn 'If Stripe refuses, stop here and say so in BOT-143. The way out is Stripe Tax, another setting.'
  step 'Send the accountant the six questions now, as an answer takes days. The sale waits for it.'
  require 'Is Managed Payments on?'
}

stage_stripe_product() {
  stage 'Sandbox: the product and its two prices'
  tickets 'BOT-144, BOT-156 (which tax code)'
  seen_by 'nobody. A sandbox is a copy of Stripe for tests, and no real money moves in it.'
  open_url 'https://dashboard.stripe.com/'
  step 'In the account picker, choose Sandboxes, and make one. Stay in it for this stage and the next three.'
  step 'In the sandbox, open the Product catalog and choose Create product.'
  print_product
  note 'For the sandbox either code will do. For the real one, the accountant says which.'
  note 'How: https://docs.stripe.com/payments/managed-payments/set-up'
  step 'Note the ids of the two prices. They start with price_, and are not secret.'
  require 'Does the sandbox have the product, with both prices?'
}

stage_stripe_portal() {
  stage 'Sandbox: the customer portal'
  tickets 'BOT-145'
  seen_by 'nobody yet. Later it is the page where a buyer cancels or changes their card.'
  step 'In the sandbox, open Settings, Billing, Customer portal.'
  print_portal
  step 'Switch plan: on, with both prices. If Stripe does not let you, leave it off.'
  note 'Whether it works with Managed Payments is not known yet. The sandbox run, BOT-141, tells.'
  note 'How: https://docs.stripe.com/customer-management/configure-portal'
  require 'Is the portal of the sandbox saved?'
}

stage_stripe_retries() {
  stage 'Sandbox: failed payments, emails and links'
  tickets 'BOT-146'
  seen_by 'nobody yet. Later, a buyer whose card fails gets these emails.'
  step 'In the sandbox, open Billing, Revenue recovery, Retries.'
  print_retries
  step 'Then Emails, beside Retries.'
  print_emails
  step 'Then Settings, Checkout.'
  print_checkout_links
  note 'How: https://docs.stripe.com/billing/revenue-recovery/smart-retries'
  require 'Are the retries, the emails and the links set?'
}

stage_stripe_sandbox() {
  local events
  stage 'Sandbox: the key, the events and a check'
  tickets 'BOT-147 (the settings), BOT-141 (the test run)'
  seen_by 'nobody. All of it is on this computer.'
  say 'The sandbox never goes on the VPS: the server there refuses a test key. Its settings go into'
  say "$SERVER_DIR/.env on this computer, which git leaves alone."
  step 'In the sandbox, open API keys and make a key with permissions of its own.'
  print_key_permissions
  note 'How: https://docs.stripe.com/keys/restricted-api-keys'

  say 'The events reach this computer through the Stripe CLI, which needs no endpoint in the dashboard:'
  note 'To install it: https://docs.stripe.com/stripe-cli'
  change on_laptop 'the CLI on this computer, which is then signed in. Choose the sandbox.' 'stripe login'
  look on_laptop "it shows the signing secret of the events, for .env. Do not paste it here." \
    'stripe listen --print-secret'
  events=$(stripe_events)
  code_says 'which events it uses' "$events" || return 1
  change on_laptop 'what a server on this computer has, as it gets the events. For the test run, not for now.' \
    "stripe listen --events $(paste -sd, - <<<"$events") --forward-to localhost:3000$WEBHOOK_PATH"
  note 'If the log there says that they are of another API version, add --latest.'

  change on_laptop 'a new .env on this computer, unless there is one.' \
    "cd '$SERVER_DIR' && umask 077 && cp -n .env.example .env"
  change on_laptop 'the settings for tests on this computer.' "nano '$SERVER_DIR/.env'"
  say 'Fill these in, in the editor and never here:'
  printf '    %s\n' 'AUTH_SECRET, any 32 characters, as it is for tests alone' 'STRIPE_MODE=test' "${STRIPE_SETTINGS[@]}"
  printf '\n'
  pause 'Press Enter to check that the names are there.'
  until_ok 'A name is missing, or has nothing after it.' \
    check_local_settings AUTH_SECRET STRIPE_MODE "${STRIPE_SETTINGS[@]}"

  change on_laptop 'the packages of the server on this computer.' "cd '$SERVER_DIR' && npm ci && npm run build"
  look on_laptop 'it asks Stripe for the two prices.' \
    "cd '$SERVER_DIR' && node --env-file=.env dist/billingCheck.js"
  say 'Good is Mode: test, usd 300 for monthly, usd 2400 for yearly, a tax code for each, and no'
  say 'line that starts with Warning.'
  printf '\n'
  require 'Does billing-check say that?'
  step 'The test run itself, with a payment, a refund and a card that fails, is for an agent: BOT-141.'
  say 'Tell it that the sandbox settings are ready. It does not hold the next stages up.'
}

stage_server_update() {
  local ending=':phase-5'
  stage 'Put the server with Lander Plus on the VPS'
  tickets 'BOT-151'
  seen_by 'anyone who knows the address can read /pricing, /terms and /thanks, which say that Lander'
  say 'Plus is not on sale yet. Search engines are told to leave them out. The extension shows nothing new.'
  recall_server_ipv4
  if confirm 'Has phase 5 been merged into main?'; then ending=''; fi
  change on_vps 'which server the VPS runs, from the next start.' \
    "cd $DEPLOY_DIR && sed -i 's|lander-ntp-server.*|lander-ntp-server$ending|' compose.yaml"
  if [[ -n "$ending" ]]; then note 'After that merge, come back to this stage to take the tag off again.'; fi
  look on_vps 'good is mem_limit: 1g.' "cd $DEPLOY_DIR && grep -n mem_limit compose.yaml"
  say 'If it prints nothing, or another number, put this line under server:, level with restart:'
  printf '    mem_limit: 1g\n'
  change on_vps 'how much memory the server may take, from the next start.' "nano $DEPLOY_DIR/compose.yaml"

  printf '\n'
  say 'This script now signs in to the VPS with ssh, and only reads there.'
  pause 'Press Enter to see how much memory the VPS has free.'
  if ! check_free_memory; then
    warn "Under $MEMORY_WANTED_MB MB free, or not known. The server may take 1 GB while it converts a photo."
    say 'With less, the VPS can run out, and end that conversion or another site.'
    require 'Go on all the same?'
  fi

  change on_vps 'what is downloaded on the VPS. The server that runs stays.' "cd $DEPLOY_DIR && docker compose pull"
  restart_server
  until_ok 'The server is not healthy yet. Give it a minute.' check_health
  until_ok 'It has to be healthy, with a limit of 1 GB. Is mem_limit: 1g there, and was up -d run?' \
    check_container
  until_ok 'The pages are not there, so this is still the server of phase 4.' check_pages
  until_ok 'Selling has to be off. Take SELLING_ENABLED out of .env.' check_selling off
}

stage_photos_bucket() {
  stage 'Own photos: a second bucket'
  tickets 'BOT-151'
  seen_by 'nobody.'
  open_url 'https://dash.cloudflare.com/?to=/:account/r2/overview'
  step 'Make a second bucket. Never use the one of the database dumps.'
  step 'Keep it private: no public address and no domain of its own.'
  step 'Give it no lifecycle rule, as that would delete photos. Choose no jurisdiction, such as EU.'
  step 'Under Account Details, beside API Tokens, choose Manage, and make a token of its own:'
  say 'Object Read & Write, for this bucket only.'
  note 'Keep the key ID and the secret in your password manager. R2 shows the secret once.'
  note 'How: https://developers.cloudflare.com/r2/api/tokens/'
  step 'Look at the price: https://developers.cloudflare.com/r2/pricing/'
  note 'All accounts together may keep 10 GB, and then the server takes no more. That needs no setting.'
  require 'Are the bucket and its token ready?'
}

stage_photos_server() {
  stage 'Own photos: the proxy and the settings'
  tickets 'BOT-151'
  seen_by 'nobody. Adding photos needs Lander Plus, which nobody can buy yet.'
  recall_server_ipv4
  say 'The proxy refuses all over 16 KB. A photo is up to 25 MB, and what Stripe sends can be over 16 KB'
  say 'too, so each address needs a location of its own.'
  step "In a checkout of the infra repository, open $VHOST_FILE."
  step 'If it has no locations for Stripe and photos yet, put these above the line location / {'
  printf '\n'
  print_plus_locations
  printf '\n'
  note 'It is from stand-up.sh --print-vhost, which prints the whole file.'
  say 'Test it against a copy first:'
  change on_laptop 'only /tmp on the VPS, which gets a copy. Nothing reads it yet.' \
    "scp $VHOST_FILE debian@$SERVER_IPV4:/tmp/lander.conf"
  change on_vps 'only /tmp in the container of Nginx.' \
    "cd $INFRA_DIR && docker compose cp /tmp/lander.conf nginx:/tmp/lander.conf"
  change on_vps "only a copy in /tmp. Good is two lines, location = $WEBHOOK_PATH { and location = $PHOTOS_PATH {. Fewer is a failure." \
    "cd $INFRA_DIR && docker compose exec nginx sh -c '$(print_plus_trial)'"
  printf '\n'
  require 'Did it print both lines? If not, correct the file: nothing is live yet.'
  step 'Commit and push the file. Then:'
  change on_vps 'the proxy of every site on the VPS, if the test passes.' \
    "cd $INFRA_DIR && git pull && docker compose exec nginx nginx -t && docker compose exec nginx nginx -s reload"
  printf '\n'
  if ! confirm 'Did the test pass and Nginx reload?'; then
    warn 'Put the old file back now. With a bad one, the next restart of Nginx stops every site.'
    change on_vps 'the file, back to what it was before the pull.' \
      "cd $INFRA_DIR && git checkout ORIG_HEAD -- $VHOST_FILE && docker compose exec nginx nginx -t"
    step 'Revert the commit in the infra repository too, or the next git pull brings it back.'
    return 1
  fi
  until_ok 'It has to be refused for its session, with 401. A 413 is Nginx: the location is not live.' \
    check_unsigned_upload

  settings_to_write "${PHOTO_SETTINGS[@]}"
  note 'All three, or the server does not start. R2_ACCOUNT_ID is there from the dumps, and counts for both.'
  restart_server
  until_ok 'The server is not healthy yet. Give it a minute.' check_health
  until_ok 'A setting is missing in the running server.' check_settings R2_ACCOUNT_ID "${PHOTO_SETTINGS[@]}"

  say 'Last, a picture. It is converted on the VPS as an upload would be, and kept nowhere:'
  look on_laptop 'good is a line with maximumMemoryMb, the memory it took.' \
    "ssh debian@$SERVER_IPV4 'cd $DEPLOY_DIR && docker compose exec -T server npm run --silent photo-check' < '$SAMPLE_PHOTO'"
  note 'Try a large one of your own too. A photo may have 60 megapixels, and an AVIF 24.'
  printf '\n'
  require 'Did it print that line?'
}

stage_google_project() {
  local scopes
  stage 'Google Calendar: the project'
  tickets 'BOT-150'
  seen_by 'only the test users that you name.'
  scopes=$(google_scopes)
  code_says 'which scopes it asks for' "$scopes" || return 1
  open_url 'https://console.cloud.google.com/projectcreate'
  step 'Make a project named Lander.'
  next_page 'https://console.cloud.google.com/apis/library/calendar-json.googleapis.com'
  step 'Look for the Google Calendar API, and enable it in that project.'
  next_page 'https://console.cloud.google.com/auth/overview'
  step "Set up Google's sign-in page. App name: Lander. The support and contact emails are yours."
  step 'Audience: External.'
  warn 'Never Personal, which Google also offers: only you could connect, and it cannot be changed later.'
  next_page 'https://console.cloud.google.com/auth/branding'
  step "Home page: $SERVER_ADDRESS/pricing"
  step "Privacy policy: $POLICY_ADDRESS"
  step "Authorized domain: $ROOT_DOMAIN"
  next_page 'https://console.cloud.google.com/auth/scopes'
  step 'Add these two scopes and no others. Both only read:'
  indent '    ' <<<"$scopes"
  step 'Note in BOT-150 which kind Google says each is: sensitive, or restricted.'
  next_page 'https://console.cloud.google.com/auth/audience'
  step 'Leave the app in Testing, and add yourself and the test account for the stores as test users.'
  note 'In Testing a connection ends after 7 days, and is made again. How: https://support.google.com/cloud/answer/15549945'
  next_page 'https://console.cloud.google.com/auth/clients'
  step 'Create a client of the type Web application, with this authorized redirect URI:'
  printf '    %s%s\n' "$SERVER_ADDRESS" "$GOOGLE_CALLBACK_PATH"
  step 'It needs no JavaScript origin.'
  note 'Keep the client ID and the secret in your password manager. Google shows the secret once.'
  require 'Are the API, the two scopes, the test users and the client ready?'
}

stage_google_server() {
  stage 'Google Calendar: the settings'
  tickets "BOT-150, BOT-273 (Google's approval)"
  seen_by 'nobody but an account with Lander Plus and a Google test user.'
  recall_server_ipv4
  say 'The server encrypts what Google gives it. The key for that is made on the VPS, and not shown:'
  # shellcheck disable=SC2016 # The VPS makes the key.
  change on_vps '.env, which gets a TOKEN_ENCRYPTION_KEY unless one is there.' \
    "cd $DEPLOY_DIR && { grep -q '^TOKEN_ENCRYPTION_KEY=.' .env || printf '\\nTOKEN_ENCRYPTION_KEY=%s\\n' \"\$(openssl rand -hex 32)\" >> .env; }"
  warn 'Do not restart the server yet: it needs all three settings, or it does not start.'
  settings_to_write "${GOOGLE_SETTINGS[@]}"
  warn 'Copy the key from the editor to your password manager. Without it everyone has to connect again.'
  restart_server
  until_ok 'The server is not healthy yet. Give it a minute.' check_health
  until_ok 'A setting is missing in the running server.' check_settings "${GOOGLE_SETTINGS[@]}"
  step "Google's approval, BOT-273, takes a video of the whole flow, a reason for each scope, and the"
  say "home page and the privacy policy on $ROOT_DOMAIN, which is checked to be yours."
  warn "The policy is on GitHub now, so it needs a page on $ROOT_DOMAIN before you ask."
  say 'The sale waits for this approval, so start on it as soon as the Calendar Widget is there to film.'
  step 'Before Google looks, the app has to leave Testing. Until it is approved, 100 people at most may'
  say 'ever connect, and each sees a warning. So only you, testers and the stores should.'
  note 'What Google asks for: https://support.google.com/cloud/answer/13464321'
}

stage_checks() {
  stage 'Check the running server'
  tickets 'BOT-147, BOT-150, BOT-151'
  seen_by 'nobody. This stage only reads, so run it whenever you like.'
  recall_server_ipv4
  until_ok 'Health is not right.' check_health
  until_ok 'A page is missing.' check_pages
  until_ok 'The server has to refuse it, with 400 or 503. Another answer is from Cloudflare or Nginx.' \
    check_unsigned_event 400 503
  until_ok 'It has to be refused for its session, with 401. A 413 is Nginx: the location is not live.' \
    check_unsigned_upload
  until_ok 'The container is not right.' check_container
  say 'The settings that the running server has, by name:'
  until_ok 'Own photos or Google calendars are not set up.' \
    check_settings R2_ACCOUNT_ID "${PHOTO_SETTINGS[@]}" "${GOOGLE_SETTINGS[@]}"
  say 'And those of Stripe, which come at the next stage:'
  check_settings "${STRIPE_SETTINGS[@]}" || note 'Not all there yet, which is right before the next stage.'
  until_ok 'The two pages have to say the same.' check_selling_agrees
}

# Either is right here, as this stage may be run after the sale has begun.
check_selling_agrees() { check_selling off || check_selling on; }

stage_live_stripe() {
  stage 'Live: Stripe with real money, still not on sale'
  tickets 'BOT-143 to BOT-147, BOT-156'
  seen_by 'nobody. Only accounts that you mark can buy, and none is marked yet.'
  recall_server_ipv4
  say 'From here on real money can move. A sandbox shares nothing with it, so all is set again.'
  require 'Has the sandbox run, BOT-141, passed, the refund included?'
  require 'Has the accountant or Stripe said which tax code is right?'
  open_url 'https://dashboard.stripe.com/products'
  step 'Leave the sandbox: the dashboard must not say sandbox or test anywhere.'
  print_product
  next_page 'https://dashboard.stripe.com/settings/billing/portal'
  print_portal
  step 'Switch plan: on only if it worked in the sandbox.'
  next_page 'https://dashboard.stripe.com/revenue_recovery/retries'
  print_retries
  next_page 'https://dashboard.stripe.com/revenue_recovery/emails'
  print_emails
  next_page 'https://dashboard.stripe.com/settings/checkout'
  print_checkout_links
  require 'Are the product, the portal, the retries, the emails and the links set, all live?'

  open_url 'https://dashboard.stripe.com/webhooks'
  step 'Create an event destination, of the type Webhook endpoint.'
  print_webhook
  note 'The dashboard suggests Thin. The server cannot read those. How: https://docs.stripe.com/webhooks'
  warn 'If it does not offer that version, stop: the server and the endpoint have to have the same one.'
  next_page 'https://dashboard.stripe.com/apikeys'
  step 'Make a live key with permissions of its own.'
  print_key_permissions
  require 'Are the endpoint and the key made?'

  settings_to_write "${STRIPE_SETTINGS[@]}"
  note 'All four, and the live ones. Leave SELLING_ENABLED and STRIPE_MODE out.'
  look on_vps 'it asks Stripe for the two prices, with the new settings, beside the running server.' \
    "cd $DEPLOY_DIR && docker compose run --rm server npm run billing-check"
  say 'Good is Mode: live, usd 300 for monthly, usd 2400 for yearly, a tax code for each, and no'
  say 'line that starts with Warning.'
  printf '\n'
  require 'Does billing-check say that?'
  restart_server
  until_ok 'The server is not healthy yet. Give it a minute.' check_health
  until_ok 'A setting is missing in the running server.' check_settings "${STRIPE_SETTINGS[@]}"
  until_ok 'It has to be refused for its signature, with 400.' check_unsigned_event 400
  until_ok 'Selling has to be off. Take SELLING_ENABLED out of .env.' check_selling off
}

stage_live_purchase() {
  local entitlement
  stage 'Live: buy it once yourself, and refund it'
  tickets 'BOT-154'
  seen_by 'only you. Your own account sees the offer, and your card is charged.'
  recall_server_ipv4
  until_ok 'Selling has to be off for this.' check_selling off
  until_ok 'That is not an email address.' ask_buyer
  entitlement="cd $DEPLOY_DIR && docker compose exec server npm run show-entitlement -- $BUYER_EMAIL"
  change on_vps 'your account, which may then buy while nobody else can.' \
    "cd $DEPLOY_DIR && docker compose exec server npm run mark-preview -- $BUYER_EMAIL"
  step 'Use a build of the extension that has Lander Plus, signed in as that account.'
  note 'For an unpacked build, its ID has to be in TRUSTED_EXTENSION_IDS.'
  step 'Open a new tab, then the account section of the settings, and choose Upgrade.'
  step "Pay for the monthly plan, $MONTHLY_PRICE plus tax, with a real card. This charges you."
  look on_vps 'good is "state": "active".' "$entitlement"
  step 'Look at your account section: the plan is there, and Manage subscription opens the portal.'
  next_page 'https://dashboard.stripe.com/webhooks'
  step 'Look at the deliveries of the endpoint: none may have failed.'
  printf '\n'
  require 'Are all three right?'

  open_url 'https://dashboard.stripe.com/payments'
  step 'Open the payment, and refund all of it. This is also how you keep the promise of 30 days.'
  note 'Stripe may keep its fee.'
  look on_vps 'good is "state": "ended", within a minute or two.' "$entitlement"
  printf '\n'
  if ! confirm 'Does it say ended?'; then
    change on_vps 'what the server has on record for that account, which becomes what Stripe says.' \
      "cd $DEPLOY_DIR && docker compose exec server npm run reconcile-stripe -- $BUYER_EMAIL"
    warn 'Do not sell yet, even if this put it right: the server did not hear of a refund. See BOT-141.'
    return 1
  fi
  step 'In Stripe, look at the subscription too: it has to be canceled.'
  require 'Is it canceled?'
  change on_vps 'your account, which is then as any other again.' \
    "cd $DEPLOY_DIR && docker compose exec server npm run unmark-preview -- $BUYER_EMAIL"
}

stage_selling() {
  local store stores=()
  stage 'Live: start the sale'
  tickets 'BOT-155 (the launch), BOT-152 (the switch on the website)'
  seen_by 'everyone, a step at a time: the listings, then the server, then the extension of each store.'
  recall_server_ipv4
  require 'Has Google approved Calendar (BOT-273)?'
  require 'Have you reviewed the terms and every word, and set reviewed to true (BOT-149)?'
  require 'Does the privacy policy tell of Stripe, own photos and Google (BOT-135)?'
  require 'Has the accountant answered (BOT-156)?'
  require 'Did your own purchase and refund work (BOT-154)?'
  say "The website has to have the switch before you go on, with each store off: $PHOTO_LIST"
  until_ok 'It needs "paid": { "chrome": false, "edge": false, "firefox": false }, each a plain true or false.' \
    check_paid_block

  printf '\n'
  say 'Step 1, the listings. Anyone who opens one then reads of Lander Plus and its prices.'
  step 'Chrome Web Store: declare in-app purchases, and give the prices.'
  step 'Microsoft Edge Add-ons: name what can be bought, and the range of prices.'
  step 'Firefox Add-ons: tick that it requires payment, and give the prices.'
  note "A store that takes longer can follow later. The prices: $MONTHLY_PRICE or $YEARLY_PRICE, plus tax."
  require 'Is the new listing of at least one store live, with a version that has Lander Plus?'

  printf '\n'
  say 'Step 2, the server. After it, /pricing and /terms no longer say that Lander Plus is not on sale,'
  say 'and search engines may list them. The extension still shows no offer.'
  if check_selling on; then
    say 'That is done already.'
  else
    # One that is on already would offer it before its listing is looked at in step 3.
    until_ok 'A store is on already. Untick it in the setting of BOT-152 first.' check_no_store_on
    change on_vps 'the settings, once the server starts again.' "nano $DEPLOY_DIR/.env"
    say 'Add this line. It is no secret:'
    printf '    SELLING_ENABLED=true\n'
    restart_server
    until_ok 'The server is not healthy yet. Give it a minute.' check_health
    until_ok 'The pages still say that it is not on sale. Was up -d run?' check_selling on
  fi

  printf '\n'
  say 'Step 3, the extension, one store at a time. In about seven hours after its key is on, everyone who'
  say 'has the extension from that store sees the offer. Brave, Opera and Vivaldi go by the key of chrome.'
  for store in chrome edge firefox; do
    printf '\n'
    if ! confirm "$store: are its new listing and the version with Lander Plus live?"; then
      note "Left off. Come back with --from $_STAGE_INDEX."
      continue
    fi
    step "In the website's admin, tick $store in the setting of BOT-152. It changes who sees the offer."
    pause 'Press Enter to check the photo list. It may be an hour old.'
    until_ok "The photo list does not say \"$store\": true yet." check_paid_store "$store"
    stores+=("$store")
  done
  ((${#stores[@]})) || {
    warn 'No store is on, so nobody sees the offer yet.'
    return 1
  }

  printf '\n'
  say "On sale: ${stores[*]}."
  say 'To stop, untick the store. To stop at once, for every store, take SELLING_ENABLED out of .env too, and:'
  printf '    cd %s && docker compose up -d\n' "$DEPLOY_DIR"
  say "It has stopped once $SERVER_ADDRESS/pricing says that it is not on sale. Whoever has paid keeps Lander Plus."
  look on_vps 'lines for you to act on. README.md says what each means.' \
    "cd $DEPLOY_DIR && docker compose logs server | grep '\"source\":\"stripe\"' | grep '\"level\":\"error\"'"
  printf '\n'
}

resume_hint() {
  printf '\n'
  note "Stopped at stage $_STAGE_INDEX. Go on with: server/ops/plus.sh --from $_STAGE_INDEX"
}

run_plus() {
  local first=1 index saved
  TOTAL_STAGES=${#STAGES[@]}

  case "${1:-}" in
    --list) print_stages; return ;;
    --from) first="${2:-}" ;;
    '')
      saved=$(_existing NEXT_STAGE || true)
      if [[ -n "$saved" ]] && confirm "Go on at stage $saved?"; then first="$saved"; fi
      ;;
    *) first='' ;;
  esac
  if ! [[ "$first" =~ ^[0-9]{1,2}$ ]] || ((10#$first < 1 || 10#$first > TOTAL_STAGES)); then
    warn "Usage: plus.sh [--from <1 to $TOTAL_STAGES>] | --list"
    return 1
  fi
  first=$((10#$first))

  banner 'Turn Lander Plus on'
  _STAGE_INDEX=$first
  trap resume_hint EXIT
  for ((index = first; index <= TOTAL_STAGES; index++)); do
    remember NEXT_STAGE "$index"
    _STAGE_INDEX=$((index - 1)) # `stage` adds one
    "${STAGES[index - 1]}"
  done
  trap - EXIT
  rm -f "$ENV_FILE"
  WRITTEN_ENV=()
  finish
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  run_plus "$@"
fi
