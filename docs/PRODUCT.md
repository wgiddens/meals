# Family Meals – product vision

Nobody in the house has to plan dinner. Each week a dinner plan simply shows
up, Shannon approves it in a few taps, and the groceries for it arrive in one
Walmart pickup. Less chaos, fewer last-minute meals out, no more "what's for
dinner" at 5 o'clock.

The job of this product is not to help us plan. It is to take planning off our
plate entirely.

This document is the source of truth for what we build and why. Where the
code or other docs disagree with it, this document wins. What we build next,
and what has to come first, lives in the tracker, not here (see Roadmap).

## Who it's for

- **Now:** Will and Shannon, a family of four (two daughters).
- **Primary approver: Shannon.** Her yes is the one that matters, so
  everything is designed around instant, low-effort approval. Will also
  receives the plan.
- **An AI assistant** (Claude, ChatGPT, Gemini) that either of us can ask to
  read or change the plan, over MCP.
- **Later (not built for yet):** multiple families, as a real product.

## Success measures

- A plan arrives every week without anyone starting it.
- Shannon approves the week in under two minutes, with two swaps or fewer.
- One weekly Walmart pickup replaces most small grocery trips.
- Fewer dinners out because nothing was planned.

## What matters when we plan

### Hard rules

- **Allergies are absolute filters, not preferences.** Peanuts are excluded
  from every meal and every grocery item. The allergy list must be easy to
  extend.
- **Wednesday is church night.** The plan always uses a really quick dinner,
  like a bagged pasta meal, or plans to pick something up. No make-ahead
  meals; they don't work for our family.
- **Time and energy matter more than variety on busy nights.**

### Design principles

- **React, don't recall.** Never ask "what do you want to eat?" from a blank
  slate. The app suggests meals and we tap yes, no, or maybe sometime.
- **Near-zero maintenance.** Adding a meal must take seconds, such as snapping
  a photo of dinner and letting the app work out what it was. If entering
  meals feels like work, the app won't get used.
- **Cheap to run.** Hosting stays free, or at least very cheap.

### Lessons from HelloFresh

We used HelloFresh for a while. The parts we liked are the core of this app;
the parts that failed are what it must avoid.

- **Kept:** being offered choices, so we had a plan, and being nudged to try
  meals we'd never cook on our own.
- **Avoided: cost.** Ingredients come from our regular Walmart shop, not meal
  kits.
- **Avoided: long prep.** Every suggestion, especially new ones, must fit our
  weeknight time: about 30 minutes is the target, 45 to 60 minutes only
  occasionally.

### Scope

- **Dinners are planned.**
- **Breakfasts and school lunches are staples** that are restocked
  automatically, not planned: Pop-Tarts, cereal, oatmeal, microwave pasta
  cups, grapes.

## How it reaches us

- Nobody plans on Sunday. A draft arrives **Saturday afternoon** by default,
  close to the Walmart pickup. Delivery day and time are configurable.
- A **text to Shannon's and Will's phones** with a link to a simple mobile web
  page.
- The page shows the week's dinners with **Approve** and **Swap** on each,
  then later **Loved it / Never again** ratings.
- Swaps come from the favourites list by default, with at most one new idea a
  week, clearly marked as new.
- No native app for now; revisit if this becomes a product.

## How new meals get in

Coming up with new meals ourselves is the barrier, so the app brings them to
us. Every new meal is about 30 minutes and peanut-free.

1. **One new meal in every weekly plan**, picked to resemble what we already
   like (we love Alfredo, so try a quick carbonara), clearly marked as new.
2. **A "try these?" stack** of suggestions to swipe through anytime, such as
   waiting in the pickup line. Yes adds a meal to the try list.
3. **Capture from anywhere:** snap a photo of a meal we enjoyed, or share a
   recipe link or video, and the app works out the dish.
4. **Graduation:** after we try a new meal, "loved it" moves it onto the
   favourites list automatically.

### Starting favourites

Eight dinners to seed the favourites list. The app's suggestions grow the list
from here.

1. Hamburgers
2. Lasagna
3. Shannon's barbecue chicken
4. Alfredo
5. Chicken and gnocchi soup
6. Tacos
7. Breakfast-for-dinner: pancakes or waffles (quick)
8. Steak on the grill

## Roadmap

The roadmap lives in GitHub issues, not in this document. Each idea is an
issue labelled `idea`, and blocked-by links record what has to come first;
which idea to take next is decided when one is picked up for shaping. The
flow and tracker settings are in [`docs/wg/`](wg/tracker.md).

## Not now

- Recipes and step-by-step cooking.
- Nutrition tracking.
- Multiple families. One invite-only family with personal accounts is
  enough until then.

## Open questions

- **Allergies beyond peanuts?** Any other allergies or hard no's? For now
  peanuts only; the list stays easy to extend.
