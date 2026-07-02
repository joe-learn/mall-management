
#  SMS Integration Problem Analysis & Fix Plan

## Project Context

The money transfer system is working correctly.

The current issue is only with the SMS processing system.

The Android app successfully: - Reads SMS messages from Vodafone Cash -
Receives all incoming wallet messages

But after reading the messages: - It does not classify them - It does
not link them to the correct transaction - It does not update the wallet
balance - It does not save them correctly in previous transactions

------------------------------------------------------------------------

# Current Problem

When sending money using Vodafone Cash:

Example:

Send 10 EGP.

Vodafone sends multiple SMS messages:

Message 1:

    تم استلام ١٠ ج

This represents the transaction amount/status.

Message 2:

    تم استلام ٥٠ جنيه

This represents the remaining wallet balance.

Message 3:

    تم استلام ٢٠ جنيه

This can represent cashback/reward/bonus.

The app currently reads all messages as the same type:

    Received amount = X

and does nothing after that.

------------------------------------------------------------------------

# Expected Behavior

The system must understand the difference between SMS types.

Every SMS should be classified.

Possible categories:

## 1. Transaction Confirmation

Example: - Transfer completed - Money sent - Money received

This should: - Update transfer status - Save transaction history -
Affect wallet balance

## 2. Wallet Balance Message

Example: - Remaining balance - Current wallet amount

This should: - Update the current balance of the SIM/wallet - NOT create
a money transaction

## 3. Cashback / Reward

Example: - Bonus - Cashback - Promotion reward

This should: - Be saved as a separate operation type - Affect balance
only if required by business logic

------------------------------------------------------------------------

# Required Analysis

Before coding, analyze:

## 1. SMS Receiver

Check:

-   Where SMS enters the app
-   How SMS text is extracted
-   Whether sender number/name is saved
-   Whether SIM source is known

Need to confirm:

Which SIM received the SMS?

Because multiple SIM cards may exist.

------------------------------------------------------------------------

## 2. SMS Parser

Current parser is too simple.

Need to create a real parser.

It should extract:

-   Network
-   SMS type
-   Amount
-   Transaction number
-   Phone number if available
-   Timestamp

Example output:

``` json
{
"type": "transfer_confirmation",
"amount": 10,
"network": "Vodafone",
"transaction_id": "xxxx",
"status": "completed"
}
```

------------------------------------------------------------------------

# Database Requirements

Check existing Supabase tables.

The system needs a clear relation:

SMS ↓ Transaction ↓ Wallet/SIM ↓ Shift

Possible structure:

## sms_transactions

Fields:

-   id
-   sim_id
-   raw_message
-   parsed_type
-   amount
-   created_at

## transfers

Update:

-   status
-   sms_id
-   completed_at

## wallet_transactions

Every balance change must create a record:

Fields:

-   sim_id
-   shift_id
-   type
-   amount
-   before_balance
-   after_balance
-   source

------------------------------------------------------------------------

# Balance Update Logic

Do not update balance from every SMS.

Example:

Received:

10 EGP transfer

Balance message:

50 EGP

Cashback:

20 EGP

The app should not calculate:

10 + 50 + 20

because 50 is already the wallet balance.

Correct logic:

Transaction: +/- 10

Balance SMS: set wallet balance = 50

Cashback: +20 if business rules require

------------------------------------------------------------------------

# Matching SMS With Transfer

When employee starts a transfer:

Create:

status = pending

After SMS arrives:

Find matching transaction using:

-   amount
-   time range
-   SIM
-   network
-   transaction id

Then:

pending -\> completed

------------------------------------------------------------------------

# Testing Plan

Test these scenarios:

## Scenario 1

Send 10 EGP.

Receive:

-   confirmation SMS
-   balance SMS

Expected:

-   one completed transaction
-   balance updated

## Scenario 2

Receive money from customer.

Expected:

-   receive transaction created
-   balance increased

## Scenario 3

Cashback message.

Expected:

-   saved separately
-   does not duplicate transfer

## Scenario 4

Multiple SIM cards.

Expected:

Each SMS affects only its own SIM wallet.

------------------------------------------------------------------------

# Goal

Create a reliable SMS processing engine where:

SMS arrives ↓ System understands message type ↓ Links it to the correct
SIM/wallet ↓ Updates transaction status ↓ Updates balance ↓ Shows it in
previous transactions

The employee should never manually confirm a transfer.
